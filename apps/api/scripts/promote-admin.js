import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { PrismaClient } from "@prisma/client";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(scriptDir, "../../../.env") });

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: pnpm --filter @taskforge/api admin:promote -- <existing-account-email>");
  process.exitCode = 1;
} else {
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.update({
      where: { email },
      data: { role: "ADMIN" },
      select: { email: true, role: true }
    });
    console.log(`Promoted ${user.email} to ${user.role}.`);
  } catch (error) {
    if (error?.code === "P2025") {
      console.error(`No account exists for ${email}. Register it first, then promote it.`);
    } else {
      console.error("Could not promote the account to admin.", error);
    }
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
