CREATE TABLE "read_aloud_attempts" (
	"id" serial PRIMARY KEY NOT NULL,
	"assignment_id" integer NOT NULL,
	"student_id" integer NOT NULL,
	"passage_id" text NOT NULL,
	"attempt_no" integer NOT NULL,
	"mode" text NOT NULL,
	"read_seconds" real NOT NULL,
	"total" integer NOT NULL,
	"read" integer NOT NULL,
	"correct" integer NOT NULL,
	"flagged" integer NOT NULL,
	"cleared" integer NOT NULL,
	"inserted" integer NOT NULL,
	"wcpm" real NOT NULL,
	"wcpm_after" real NOT NULL,
	"engine" text,
	"model_id" text,
	"dtype" text,
	"device" text,
	"rtf" real,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "classes" ADD COLUMN "read_aloud_enabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "read_aloud_consent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "read_aloud_attempts" ADD CONSTRAINT "read_aloud_attempts_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_aloud_attempts" ADD CONSTRAINT "read_aloud_attempts_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "read_aloud_attempts_unique" ON "read_aloud_attempts" USING btree ("assignment_id","student_id","passage_id","attempt_no");--> statement-breakpoint
CREATE INDEX "read_aloud_attempts_assignment" ON "read_aloud_attempts" USING btree ("assignment_id");