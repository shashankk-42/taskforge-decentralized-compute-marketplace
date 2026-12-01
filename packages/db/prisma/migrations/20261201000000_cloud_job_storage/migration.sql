ALTER TABLE "Job"
ADD COLUMN "trainUploadObjectKey" TEXT,
ADD COLUMN "trainUploadedAt" TIMESTAMP(3),
ADD COLUMN "resultUploadObjectKey" TEXT,
ADD COLUMN "objectsDeletedAt" TIMESTAMP(3);
