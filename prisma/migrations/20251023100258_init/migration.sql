-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "tg_id" TEXT NOT NULL,
    "webkey" TEXT NOT NULL,
    "proxy" TEXT,
    "leverage" INTEGER NOT NULL,
    "min_spread" DOUBLE PRECISION NOT NULL,
    "max_spread" DOUBLE PRECISION,
    "value_in_position" DOUBLE PRECISION NOT NULL,
    "mcap" DOUBLE PRECISION NOT NULL,
    "liquidity" DOUBLE PRECISION NOT NULL,
    "vol_5m" DOUBLE PRECISION,
    "vol_1h" DOUBLE PRECISION,
    "vol_24h" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_tg_id_key" ON "users"("tg_id");
