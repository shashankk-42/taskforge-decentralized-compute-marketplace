import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";

export function signAccessToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, email: user.email },
    process.env.JWT_ACCESS_SECRET || "dev-secret",
    { expiresIn: process.env.JWT_ACCESS_TTL || "15m" }
  );
}

export function signRefreshToken(user) {
  return jwt.sign({ sub: user.id }, process.env.JWT_REFRESH_SECRET || "dev-refresh", {
    expiresIn: process.env.JWT_REFRESH_TTL || "30d"
  });
}

export function verifyRefreshToken(token) {
  return jwt.verify(token, process.env.JWT_REFRESH_SECRET || "dev-refresh");
}

export function requireUser(req, _res, next) {
  try {
    const header = req.headers.authorization || "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7) : null;
    const token = req.cookies.accessToken || bearer;
    if (!token) {
      const err = new Error("Authentication required");
      err.statusCode = 401;
      err.code = "AUTH_REQUIRED";
      throw err;
    }
    req.user = jwt.verify(token, process.env.JWT_ACCESS_SECRET || "dev-secret");
    next();
  } catch (_e) {
    const err = new Error("Invalid token");
    err.statusCode = 401;
    err.code = "AUTH_INVALID";
    next(err);
  }
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      const err = new Error("Forbidden");
      err.statusCode = 403;
      err.code = "FORBIDDEN";
      return next(err);
    }
    return next();
  };
}

export async function requireLenderApiKey(req, _res, next) {
  try {
    const header = req.headers.authorization || "";
    const apiKey = header.startsWith("ApiKey ") ? header.slice(7) : "";
    if (!apiKey) {
      const err = new Error("Lender API key required");
      err.statusCode = 401;
      err.code = "LENDER_AUTH_REQUIRED";
      throw err;
    }

    const prisma = req.app.get("prisma");
    const apiKeyHash = createHash("sha256").update(apiKey).digest("hex");
    const lender = await prisma.lender.findUnique({ where: { apiKeyHash } });
    if (!lender) {
      const err = new Error("Invalid lender API key");
      err.statusCode = 401;
      err.code = "LENDER_AUTH_INVALID";
      throw err;
    }
    req.lender = lender;
    next();
  } catch (err) {
    next(err);
  }
}
