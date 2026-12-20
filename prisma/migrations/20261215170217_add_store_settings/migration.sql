-- CreateTable
CREATE TABLE "store_settings" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'default',
    "store_name" VARCHAR(120) NOT NULL DEFAULT 'LOMOR',
    "store_logo_url" VARCHAR(2048),
    "store_logo_public_id" VARCHAR(255),
    "description" VARCHAR(1000),
    "contact_email" VARCHAR(255),
    "phone_number" VARCHAR(30),
    "address" JSONB,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "social_links" JSONB,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "store_settings_pkey" PRIMARY KEY ("id")
);
