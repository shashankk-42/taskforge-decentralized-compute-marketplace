import express from "express";
import argon2 from "argon2";
import { z } from "zod";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "../lib/auth.js";

export const authRouter = express.Router();

function issueSession(res, accessToken, refreshToken) {
  const secure = process.env.NODE_ENV === "production";
  res.cookie("accessToken", accessToken, {
    httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 15 * 60 * 1000
  });
  res.cookie("refreshToken", refreshToken, {
    httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 30 * 24 * 60 * 60 * 1000
  });
}

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  role: z.enum(["BORROWER", "LENDER"]).default("BORROWER")
});

authRouter.post("/register", async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const prisma = req.app.get("prisma");
    const passwordHash = await argon2.hash(body.password);
    const user = await prisma.user.create({
      data: { email: body.email, role: body.role, passwordHash }
    });
    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);
    issueSession(res, accessToken, refreshToken);
    res.status(201).json({ ok: true, user: { id: user.id, email: user.email, role: user.role } });
  } catch (err) {
    if (err.code === "P2002") {
      return res.status(409).json({ ok: false, code: "EMAIL_EXISTS", message: "An account with this email already exists" });
    }
    next(err);
  }
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  role: z.enum(["BORROWER", "LENDER", "ADMIN"]).optional()
});

authRouter.post("/login", async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const prisma = req.app.get("prisma");
    const user = await prisma.user.findUnique({ where: { email: body.email } });
    if (!user || !user.passwordHash) {
      const err = new Error("Invalid credentials");
      err.statusCode = 401;
      err.code = "AUTH_INVALID";
      throw err;
    }
    const valid = await argon2.verify(user.passwordHash, body.password);
    if (!valid) {
      const err = new Error("Invalid credentials");
      err.statusCode = 401;
      err.code = "AUTH_INVALID";
      throw err;
    }
    if (body.role && user.role !== body.role) {
      const err = new Error(`Use the ${user.role.toLowerCase()} login page for this account`);
      err.statusCode = 403;
      err.code = "AUTH_ROLE_MISMATCH";
      throw err;
    }
    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);
    issueSession(res, accessToken, refreshToken);
    res.json({ ok: true, user: { id: user.id, email: user.email, role: user.role } });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/refresh", async (req, res, next) => {
  const refreshToken = req.cookies.refreshToken;
  if (!refreshToken) {
    return res.status(401).json({
      ok: false,
      code: "AUTH_REFRESH_REQUIRED",
      message: "Refresh token required"
    });
  }

  try {
    const payload = verifyRefreshToken(refreshToken);
    if (!payload || typeof payload !== "object" || typeof payload.sub !== "string") {
      return res.status(401).json({
        ok: false,
        code: "AUTH_REFRESH_INVALID",
        message: "Your session expired. Please sign in again."
      });
    }

    const prisma = req.app.get("prisma");
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) {
      return res.status(401).json({
        ok: false,
        code: "AUTH_REFRESH_INVALID",
        message: "Your session expired. Please sign in again."
      });
    }

    const accessToken = signAccessToken(user);
    res.cookie("accessToken", accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 15 * 60 * 1000
    }).json({ ok: true, user: { id: user.id, email: user.email, role: user.role } });
  } catch (err) {
    if (err.name === "TokenExpiredError" || err.name === "JsonWebTokenError") {
      return res.status(401).json({
        ok: false,
        code: "AUTH_REFRESH_INVALID",
        message: "Your session expired. Please sign in again."
      });
    }
    return next(err);
  }
});

authRouter.post("/logout", (_req, res) => {
  res
    .clearCookie("accessToken", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" })
    .clearCookie("refreshToken", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" })
    .json({ ok: true });
});

/** DEV ONLY: get a valid access token for the seeded demo borrower without a password */
authRouter.post("/dev-login", async (req, res, next) => {
  try {
    if (process.env.NODE_ENV === "production") {
      const err = new Error("Not found");
      err.statusCode = 404;
      err.code = "NOT_FOUND";
      throw err;
    }
    const email = z.string().email().parse(req.body.email || "borrower@taskforge.local");
    if (email !== "borrower@taskforge.local") {
      const err = new Error("Demo login is only available for the seeded borrower");
      err.statusCode = 403;
      err.code = "DEMO_LOGIN_FORBIDDEN";
      throw err;
    }
    const prisma = req.app.get("prisma");
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      const err = new Error(`User ${email} not found. Run pnpm db:seed first.`);
      err.statusCode = 404;
      err.code = "USER_NOT_FOUND";
      throw err;
    }
    if (user.role !== "BORROWER") {
      const err = new Error("Demo login is only available for a borrower account");
      err.statusCode = 403;
      err.code = "DEMO_LOGIN_FORBIDDEN";
      throw err;
    }
    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);
    issueSession(res, accessToken, refreshToken);
    res.json({ ok: true, user: { id: user.id, email: user.email, role: user.role } });
  } catch (err) {
    next(err);
  }
});
