CREATE TYPE "public"."llm_call_purpose" AS ENUM('understand', 'reply');--> statement-breakpoint
CREATE TYPE "public"."llm_call_status" AS ENUM('ok', 'error');--> statement-breakpoint
CREATE TABLE "llm_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"decision_id" uuid NOT NULL,
	"purpose" "llm_call_purpose" NOT NULL,
	"prompt_version" text NOT NULL,
	"requested_model" text NOT NULL,
	"served_model" text,
	"status" "llm_call_status" NOT NULL,
	"attempts" integer NOT NULL,
	"latency_ms" integer NOT NULL,
	"prompt_tokens" integer,
	"completion_tokens" integer,
	"cost_usd" numeric(12, 8),
	"generation_id" text,
	"error_code" text,
	"error_message" text,
	"raw_output" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "llm_calls" ADD CONSTRAINT "llm_calls_decision_id_bot_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."bot_decisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_calls_decision_id_idx" ON "llm_calls" USING btree ("decision_id");--> statement-breakpoint
ALTER TABLE "bot_decisions" DROP COLUMN "model";--> statement-breakpoint
ALTER TABLE "bot_decisions" DROP COLUMN "latency_ms";--> statement-breakpoint
ALTER TABLE "bot_decisions" DROP COLUMN "prompt_tokens";--> statement-breakpoint
ALTER TABLE "bot_decisions" DROP COLUMN "completion_tokens";--> statement-breakpoint
ALTER TABLE "bot_decisions" DROP COLUMN "raw_llm_output";