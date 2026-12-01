import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";

const prisma = new PrismaClient();

const demoLenders = [
  {
    email: "lender-4090@taskforge.local",
    gpuModel: "NVIDIA RTX 4090",
    vramGb: 24,
    ramGb: 64,
    cpuModel: "AMD Ryzen 9 7950X",
    os: "Ubuntu 22.04",
    cudaVersion: "12.4",
    pricePerMinute: 4.5,
    rating: 4.9,
    jobsCompleted: 128,
    status: "OFFLINE"
  },
  {
    email: "lender-3090@taskforge.local",
    gpuModel: "NVIDIA RTX 3090",
    vramGb: 24,
    ramGb: 32,
    cpuModel: "Intel i9-12900K",
    os: "Ubuntu 22.04",
    cudaVersion: "12.1",
    pricePerMinute: 2.8,
    rating: 4.7,
    jobsCompleted: 86,
    status: "OFFLINE"
  },
  {
    email: "lender-4070@taskforge.local",
    gpuModel: "NVIDIA RTX 4070 Ti",
    vramGb: 12,
    ramGb: 32,
    cpuModel: "AMD Ryzen 7 5800X",
    os: "Windows 11",
    cudaVersion: "12.2",
    pricePerMinute: 1.9,
    rating: 4.5,
    jobsCompleted: 54,
    status: "OFFLINE"
  },
  {
    email: "lender-3060@taskforge.local",
    gpuModel: "NVIDIA RTX 3060",
    vramGb: 12,
    ramGb: 16,
    cpuModel: "Intel i5-12400F",
    os: "Ubuntu 20.04",
    cudaVersion: "11.8",
    pricePerMinute: 0.9,
    rating: 4.3,
    jobsCompleted: 31,
    status: "BUSY"
  },
  {
    email: "lender-a4000@taskforge.local",
    gpuModel: "NVIDIA RTX A4000",
    vramGb: 16,
    ramGb: 48,
    cpuModel: "Xeon W-2245",
    os: "Ubuntu 22.04",
    cudaVersion: "12.0",
    pricePerMinute: 2.2,
    rating: 4.6,
    jobsCompleted: 67,
    status: "OFFLINE"
  }
];

function apiKeyHash(email) {
  return createHash("sha256").update(`seed-${email}`).digest("hex");
}

async function main() {
  const existing = await prisma.lender.count();
  if (existing > 0) {
    console.log(`Skipping lender seed: ${existing} lender(s) already exist`);
  } else {
    for (const demo of demoLenders) {
      await prisma.user.create({
        data: {
          email: demo.email,
          role: "LENDER",
          passwordHash: null,
          lenderProfile: {
            create: {
              apiKeyHash: apiKeyHash(demo.email),
              gpuModel: demo.gpuModel,
              vramGb: demo.vramGb,
              ramGb: demo.ramGb,
              cpuModel: demo.cpuModel,
              os: demo.os,
              cudaVersion: demo.cudaVersion,
              pricePerMinute: demo.pricePerMinute,
              rating: demo.rating,
              jobsCompleted: demo.jobsCompleted,
              status: demo.status,
              lastHeartbeatAt: null
            }
          },
          wallet: {
            create: {
              balance: 0,
              totalEarned: demo.jobsCompleted * 50
            }
          }
        }
      });
    }
    console.log(`Seeded ${demoLenders.length} demo lenders`);
  }

  for (const demo of demoLenders) {
    const user = await prisma.user.findUnique({ where: { email: demo.email } });
    if (!user) continue;
    await prisma.lender.updateMany({
      where: { userId: user.id },
      data: { status: "OFFLINE", lastHeartbeatAt: null }
    });
  }

  // Seed demo borrower with pre-loaded wallet (idempotent)
  const demoBorrowerEmail = "borrower@taskforge.local";
  const existingBorrower = await prisma.user.findUnique({ where: { email: demoBorrowerEmail } });
  if (!existingBorrower) {
    // Hash of "password123" using argon2 is skipped here — we use a direct hash placeholder
    // For dev, we use passwordHash null and rely on JWT-based test login
    const borrowerUser = await prisma.user.create({
      data: {
        email: demoBorrowerEmail,
        role: "BORROWER",
        passwordHash: null,
        wallet: {
          create: {
            balance: 5000,
            escrowBalance: 0,
            totalEarned: 0,
            totalSpent: 200
          }
        }
      }
    });
    // Seed some sample transactions for the demo borrower
    await prisma.transaction.createMany({
      data: [
        {
          userId: borrowerUser.id,
          type: "CREDIT_PURCHASE",
          amount: "2000",
          balanceBefore: "0",
          balanceAfter: "2000",
          metadata: { source: "dev_topup" },
          createdAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
        },
        {
          userId: borrowerUser.id,
          type: "CREDIT_PURCHASE",
          amount: "3000",
          balanceBefore: "2000",
          balanceAfter: "5000",
          metadata: { source: "dev_topup" },
          createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
        },
        {
          userId: borrowerUser.id,
          type: "ESCROW_LOCK",
          amount: "200",
          balanceBefore: "5200",
          balanceAfter: "5000",
          metadata: { reason: "Job payment locked" },
          createdAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000)
        }
      ]
    });
    console.log(`Seeded demo borrower: ${demoBorrowerEmail} with ₹5000 balance`);
  } else {
    console.log(`Demo borrower already exists: ${demoBorrowerEmail}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
