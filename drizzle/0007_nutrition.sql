ALTER TABLE "days" ADD COLUMN "training" boolean;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "nutrition" jsonb;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "meal_nudges" boolean DEFAULT false NOT NULL;