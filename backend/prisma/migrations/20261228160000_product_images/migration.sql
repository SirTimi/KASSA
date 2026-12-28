-- Optional product photo: where the file is kept in private storage, and when
-- it last changed (used so apps fetch a new photo instead of a cached one).
ALTER TABLE "Product" ADD COLUMN "imageObject" TEXT;
ALTER TABLE "Product" ADD COLUMN "imageUpdatedAt" TIMESTAMP(3);
