-- ============================================================================
-- StaffSync Full PostgreSQL Schema for Supabase
-- Generated from 66 Mongoose models
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Model: About -> Table: abouts
CREATE TABLE IF NOT EXISTS public."abouts" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."abouts" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_abouts_org" ON public."abouts" (organization);
CREATE INDEX IF NOT EXISTS "idx_abouts_doc_gin" ON public."abouts" USING GIN (doc);

-- Model: Announcement -> Table: announcements
CREATE TABLE IF NOT EXISTS public."announcements" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."announcements" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_announcements_org" ON public."announcements" (organization);
CREATE INDEX IF NOT EXISTS "idx_announcements_doc_gin" ON public."announcements" USING GIN (doc);

-- Model: ApkVersion -> Table: apkversions
CREATE TABLE IF NOT EXISTS public."apkversions" (
  id TEXT PRIMARY KEY,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."apkversions" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_apkversions_doc_gin" ON public."apkversions" USING GIN (doc);

-- Model: Approval -> Table: approvals
CREATE TABLE IF NOT EXISTS public."approvals" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."approvals" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_approvals_org" ON public."approvals" (organization);
CREATE INDEX IF NOT EXISTS "idx_approvals_status" ON public."approvals" (status);
CREATE INDEX IF NOT EXISTS "idx_approvals_doc_gin" ON public."approvals" USING GIN (doc);

-- Model: Asset -> Table: assets
CREATE TABLE IF NOT EXISTS public."assets" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."assets" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_assets_org" ON public."assets" (organization);
CREATE INDEX IF NOT EXISTS "idx_assets_status" ON public."assets" (status);
CREATE INDEX IF NOT EXISTS "idx_assets_doc_gin" ON public."assets" USING GIN (doc);

-- Model: Attendance -> Table: attendances
CREATE TABLE IF NOT EXISTS public."attendances" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  date TIMESTAMPTZ,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."attendances" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_attendances_org" ON public."attendances" (organization);
CREATE INDEX IF NOT EXISTS "idx_attendances_status" ON public."attendances" (status);
CREATE INDEX IF NOT EXISTS "idx_attendances_doc_gin" ON public."attendances" USING GIN (doc);

-- Model: AttendanceRegularization -> Table: attendanceregularizations
CREATE TABLE IF NOT EXISTS public."attendanceregularizations" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  date TIMESTAMPTZ,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."attendanceregularizations" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_attendanceregularizations_org" ON public."attendanceregularizations" (organization);
CREATE INDEX IF NOT EXISTS "idx_attendanceregularizations_status" ON public."attendanceregularizations" (status);
CREATE INDEX IF NOT EXISTS "idx_attendanceregularizations_doc_gin" ON public."attendanceregularizations" USING GIN (doc);

-- Model: Award -> Table: awards
CREATE TABLE IF NOT EXISTS public."awards" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."awards" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_awards_org" ON public."awards" (organization);
CREATE INDEX IF NOT EXISTS "idx_awards_doc_gin" ON public."awards" USING GIN (doc);

-- Model: Badge -> Table: badges
CREATE TABLE IF NOT EXISTS public."badges" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."badges" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_badges_org" ON public."badges" (organization);
CREATE INDEX IF NOT EXISTS "idx_badges_doc_gin" ON public."badges" USING GIN (doc);

-- Model: Call -> Table: calls
CREATE TABLE IF NOT EXISTS public."calls" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."calls" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_calls_org" ON public."calls" (organization);
CREATE INDEX IF NOT EXISTS "idx_calls_status" ON public."calls" (status);
CREATE INDEX IF NOT EXISTS "idx_calls_doc_gin" ON public."calls" USING GIN (doc);

-- Model: CandidateApplication -> Table: candidateapplications
CREATE TABLE IF NOT EXISTS public."candidateapplications" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  email TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."candidateapplications" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_candidateapplications_org" ON public."candidateapplications" (organization);
CREATE INDEX IF NOT EXISTS "idx_candidateapplications_email" ON public."candidateapplications" (email);
CREATE INDEX IF NOT EXISTS "idx_candidateapplications_doc_gin" ON public."candidateapplications" USING GIN (doc);

-- Model: CelebrationGreeting -> Table: celebrationgreetings
CREATE TABLE IF NOT EXISTS public."celebrationgreetings" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."celebrationgreetings" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_celebrationgreetings_org" ON public."celebrationgreetings" (organization);
CREATE INDEX IF NOT EXISTS "idx_celebrationgreetings_status" ON public."celebrationgreetings" (status);
CREATE INDEX IF NOT EXISTS "idx_celebrationgreetings_doc_gin" ON public."celebrationgreetings" USING GIN (doc);

-- Model: ComboOff -> Table: combooffs
CREATE TABLE IF NOT EXISTS public."combooffs" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."combooffs" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_combooffs_org" ON public."combooffs" (organization);
CREATE INDEX IF NOT EXISTS "idx_combooffs_status" ON public."combooffs" (status);
CREATE INDEX IF NOT EXISTS "idx_combooffs_doc_gin" ON public."combooffs" USING GIN (doc);

-- Model: CompanyPolicy -> Table: companypolicies
CREATE TABLE IF NOT EXISTS public."companypolicies" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."companypolicies" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_companypolicies_org" ON public."companypolicies" (organization);
CREATE INDEX IF NOT EXISTS "idx_companypolicies_status" ON public."companypolicies" (status);
CREATE INDEX IF NOT EXISTS "idx_companypolicies_doc_gin" ON public."companypolicies" USING GIN (doc);

-- Model: Conversation -> Table: conversations
CREATE TABLE IF NOT EXISTS public."conversations" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."conversations" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_conversations_org" ON public."conversations" (organization);
CREATE INDEX IF NOT EXISTS "idx_conversations_doc_gin" ON public."conversations" USING GIN (doc);

-- Model: CronLog -> Table: cronlogs
CREATE TABLE IF NOT EXISTS public."cronlogs" (
  id TEXT PRIMARY KEY,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."cronlogs" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_cronlogs_doc_gin" ON public."cronlogs" USING GIN (doc);

-- Model: DailyTask -> Table: dailytasks
CREATE TABLE IF NOT EXISTS public."dailytasks" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  user_id TEXT,
  status TEXT,
  date TIMESTAMPTZ,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."dailytasks" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_dailytasks_org" ON public."dailytasks" (organization);
CREATE INDEX IF NOT EXISTS "idx_dailytasks_status" ON public."dailytasks" (status);
CREATE INDEX IF NOT EXISTS "idx_dailytasks_doc_gin" ON public."dailytasks" USING GIN (doc);

-- Model: Department -> Table: departments
CREATE TABLE IF NOT EXISTS public."departments" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."departments" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_departments_org" ON public."departments" (organization);
CREATE INDEX IF NOT EXISTS "idx_departments_doc_gin" ON public."departments" USING GIN (doc);

-- Model: EmailOtp -> Table: emailotps
CREATE TABLE IF NOT EXISTS public."emailotps" (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."emailotps" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_emailotps_doc_gin" ON public."emailotps" USING GIN (doc);

-- Model: EmployeeInteraction -> Table: employeeinteractions
CREATE TABLE IF NOT EXISTS public."employeeinteractions" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."employeeinteractions" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_employeeinteractions_org" ON public."employeeinteractions" (organization);
CREATE INDEX IF NOT EXISTS "idx_employeeinteractions_doc_gin" ON public."employeeinteractions" USING GIN (doc);

-- Model: Expense -> Table: expenses
CREATE TABLE IF NOT EXISTS public."expenses" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  date TIMESTAMPTZ,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."expenses" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_expenses_org" ON public."expenses" (organization);
CREATE INDEX IF NOT EXISTS "idx_expenses_status" ON public."expenses" (status);
CREATE INDEX IF NOT EXISTS "idx_expenses_doc_gin" ON public."expenses" USING GIN (doc);

-- Model: ExpenseCategory -> Table: expensecategories
CREATE TABLE IF NOT EXISTS public."expensecategories" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."expensecategories" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_expensecategories_org" ON public."expensecategories" (organization);
CREATE INDEX IF NOT EXISTS "idx_expensecategories_doc_gin" ON public."expensecategories" USING GIN (doc);

-- Model: FAQ -> Table: faqs
CREATE TABLE IF NOT EXISTS public."faqs" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."faqs" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_faqs_org" ON public."faqs" (organization);
CREATE INDEX IF NOT EXISTS "idx_faqs_doc_gin" ON public."faqs" USING GIN (doc);

-- Model: FAQCategory -> Table: faqcategories
CREATE TABLE IF NOT EXISTS public."faqcategories" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."faqcategories" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_faqcategories_org" ON public."faqcategories" (organization);
CREATE INDEX IF NOT EXISTS "idx_faqcategories_doc_gin" ON public."faqcategories" USING GIN (doc);

-- Model: FaceEmbedding -> Table: faceembeddings
CREATE TABLE IF NOT EXISTS public."faceembeddings" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."faceembeddings" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_faceembeddings_org" ON public."faceembeddings" (organization);
CREATE INDEX IF NOT EXISTS "idx_faceembeddings_doc_gin" ON public."faceembeddings" USING GIN (doc);

-- Model: FaceRecognitionLog -> Table: facerecognitionlogs
CREATE TABLE IF NOT EXISTS public."facerecognitionlogs" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."facerecognitionlogs" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_facerecognitionlogs_org" ON public."facerecognitionlogs" (organization);
CREATE INDEX IF NOT EXISTS "idx_facerecognitionlogs_doc_gin" ON public."facerecognitionlogs" USING GIN (doc);

-- Model: Feedback -> Table: feedbacks
CREATE TABLE IF NOT EXISTS public."feedbacks" (
  id TEXT PRIMARY KEY,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."feedbacks" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_feedbacks_doc_gin" ON public."feedbacks" USING GIN (doc);

-- Model: GeoFenceLocation -> Table: geofencelocations
CREATE TABLE IF NOT EXISTS public."geofencelocations" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."geofencelocations" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_geofencelocations_org" ON public."geofencelocations" (organization);
CREATE INDEX IF NOT EXISTS "idx_geofencelocations_doc_gin" ON public."geofencelocations" USING GIN (doc);

-- Model: HelpTopic -> Table: helptopics
CREATE TABLE IF NOT EXISTS public."helptopics" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."helptopics" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_helptopics_org" ON public."helptopics" (organization);
CREATE INDEX IF NOT EXISTS "idx_helptopics_doc_gin" ON public."helptopics" USING GIN (doc);

-- Model: Holiday -> Table: holidays
CREATE TABLE IF NOT EXISTS public."holidays" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  date TIMESTAMPTZ,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."holidays" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_holidays_org" ON public."holidays" (organization);
CREATE INDEX IF NOT EXISTS "idx_holidays_doc_gin" ON public."holidays" USING GIN (doc);

-- Model: IdempotencyKey -> Table: idempotencykeys
CREATE TABLE IF NOT EXISTS public."idempotencykeys" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  user_id TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."idempotencykeys" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_idempotencykeys_org" ON public."idempotencykeys" (organization);
CREATE INDEX IF NOT EXISTS "idx_idempotencykeys_doc_gin" ON public."idempotencykeys" USING GIN (doc);

-- Model: InteractionLog -> Table: interactionlogs
CREATE TABLE IF NOT EXISTS public."interactionlogs" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."interactionlogs" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_interactionlogs_org" ON public."interactionlogs" (organization);
CREATE INDEX IF NOT EXISTS "idx_interactionlogs_doc_gin" ON public."interactionlogs" USING GIN (doc);

-- Model: Interview -> Table: interviews
CREATE TABLE IF NOT EXISTS public."interviews" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."interviews" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_interviews_org" ON public."interviews" (organization);
CREATE INDEX IF NOT EXISTS "idx_interviews_status" ON public."interviews" (status);
CREATE INDEX IF NOT EXISTS "idx_interviews_doc_gin" ON public."interviews" USING GIN (doc);

-- Model: Invoice -> Table: invoices
CREATE TABLE IF NOT EXISTS public."invoices" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."invoices" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_invoices_org" ON public."invoices" (organization);
CREATE INDEX IF NOT EXISTS "idx_invoices_status" ON public."invoices" (status);
CREATE INDEX IF NOT EXISTS "idx_invoices_doc_gin" ON public."invoices" USING GIN (doc);

-- Model: JobOpening -> Table: jobopenings
CREATE TABLE IF NOT EXISTS public."jobopenings" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."jobopenings" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_jobopenings_org" ON public."jobopenings" (organization);
CREATE INDEX IF NOT EXISTS "idx_jobopenings_status" ON public."jobopenings" (status);
CREATE INDEX IF NOT EXISTS "idx_jobopenings_doc_gin" ON public."jobopenings" USING GIN (doc);

-- Model: Leave -> Table: leaves
CREATE TABLE IF NOT EXISTS public."leaves" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."leaves" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_leaves_org" ON public."leaves" (organization);
CREATE INDEX IF NOT EXISTS "idx_leaves_status" ON public."leaves" (status);
CREATE INDEX IF NOT EXISTS "idx_leaves_doc_gin" ON public."leaves" USING GIN (doc);

-- Model: Message -> Table: messages
CREATE TABLE IF NOT EXISTS public."messages" (
  id TEXT PRIMARY KEY,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."messages" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_messages_doc_gin" ON public."messages" USING GIN (doc);

-- Model: Notification -> Table: notifications
CREATE TABLE IF NOT EXISTS public."notifications" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  user_id TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."notifications" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_notifications_org" ON public."notifications" (organization);
CREATE INDEX IF NOT EXISTS "idx_notifications_doc_gin" ON public."notifications" USING GIN (doc);

-- Model: NotificationPreference -> Table: notificationpreferences
CREATE TABLE IF NOT EXISTS public."notificationpreferences" (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."notificationpreferences" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_notificationpreferences_doc_gin" ON public."notificationpreferences" USING GIN (doc);

-- Model: Onboarding -> Table: onboardings
CREATE TABLE IF NOT EXISTS public."onboardings" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."onboardings" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_onboardings_org" ON public."onboardings" (organization);
CREATE INDEX IF NOT EXISTS "idx_onboardings_status" ON public."onboardings" (status);
CREATE INDEX IF NOT EXISTS "idx_onboardings_doc_gin" ON public."onboardings" USING GIN (doc);

-- Model: Organization -> Table: organizations
CREATE TABLE IF NOT EXISTS public."organizations" (
  id TEXT PRIMARY KEY,
  status TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  company_code TEXT,
  slug TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."organizations" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_organizations_status" ON public."organizations" (status);
CREATE INDEX IF NOT EXISTS "idx_organizations_doc_gin" ON public."organizations" USING GIN (doc);

-- Model: Payroll -> Table: payrolls
CREATE TABLE IF NOT EXISTS public."payrolls" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."payrolls" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_payrolls_org" ON public."payrolls" (organization);
CREATE INDEX IF NOT EXISTS "idx_payrolls_status" ON public."payrolls" (status);
CREATE INDEX IF NOT EXISTS "idx_payrolls_doc_gin" ON public."payrolls" USING GIN (doc);

-- Model: Performance -> Table: performances
CREATE TABLE IF NOT EXISTS public."performances" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."performances" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_performances_org" ON public."performances" (organization);
CREATE INDEX IF NOT EXISTS "idx_performances_status" ON public."performances" (status);
CREATE INDEX IF NOT EXISTS "idx_performances_doc_gin" ON public."performances" USING GIN (doc);

-- Model: Plan -> Table: plans
CREATE TABLE IF NOT EXISTS public."plans" (
  id TEXT PRIMARY KEY,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."plans" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_plans_doc_gin" ON public."plans" USING GIN (doc);

-- Model: PlatformAuditLog -> Table: platformauditlogs
CREATE TABLE IF NOT EXISTS public."platformauditlogs" (
  id TEXT PRIMARY KEY,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."platformauditlogs" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_platformauditlogs_doc_gin" ON public."platformauditlogs" USING GIN (doc);

-- Model: PolicyAcknowledgement -> Table: policyacknowledgements
CREATE TABLE IF NOT EXISTS public."policyacknowledgements" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  user_id TEXT,
  employee_id TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."policyacknowledgements" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_policyacknowledgements_org" ON public."policyacknowledgements" (organization);
CREATE INDEX IF NOT EXISTS "idx_policyacknowledgements_empid" ON public."policyacknowledgements" (employee_id);
CREATE INDEX IF NOT EXISTS "idx_policyacknowledgements_doc_gin" ON public."policyacknowledgements" USING GIN (doc);

-- Model: Poll -> Table: polls
CREATE TABLE IF NOT EXISTS public."polls" (
  id TEXT PRIMARY KEY,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."polls" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_polls_doc_gin" ON public."polls" USING GIN (doc);

-- Model: PollVote -> Table: pollvotes
CREATE TABLE IF NOT EXISTS public."pollvotes" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."pollvotes" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_pollvotes_org" ON public."pollvotes" (organization);
CREATE INDEX IF NOT EXISTS "idx_pollvotes_doc_gin" ON public."pollvotes" USING GIN (doc);

-- Model: PreOnboarding -> Table: preonboardings
CREATE TABLE IF NOT EXISTS public."preonboardings" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  email TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."preonboardings" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_preonboardings_org" ON public."preonboardings" (organization);
CREATE INDEX IF NOT EXISTS "idx_preonboardings_status" ON public."preonboardings" (status);
CREATE INDEX IF NOT EXISTS "idx_preonboardings_email" ON public."preonboardings" (email);
CREATE INDEX IF NOT EXISTS "idx_preonboardings_doc_gin" ON public."preonboardings" USING GIN (doc);

-- Model: ProfileLog -> Table: profilelogs
CREATE TABLE IF NOT EXISTS public."profilelogs" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  user_id TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."profilelogs" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_profilelogs_org" ON public."profilelogs" (organization);
CREATE INDEX IF NOT EXISTS "idx_profilelogs_doc_gin" ON public."profilelogs" USING GIN (doc);

-- Model: Project -> Table: projects
CREATE TABLE IF NOT EXISTS public."projects" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."projects" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_projects_org" ON public."projects" (organization);
CREATE INDEX IF NOT EXISTS "idx_projects_status" ON public."projects" (status);
CREATE INDEX IF NOT EXISTS "idx_projects_doc_gin" ON public."projects" USING GIN (doc);

-- Model: ProjectMessage -> Table: projectmessages
CREATE TABLE IF NOT EXISTS public."projectmessages" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."projectmessages" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_projectmessages_org" ON public."projectmessages" (organization);
CREATE INDEX IF NOT EXISTS "idx_projectmessages_doc_gin" ON public."projectmessages" USING GIN (doc);

-- Model: ProjectResponsibility -> Table: projectresponsibilities
CREATE TABLE IF NOT EXISTS public."projectresponsibilities" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."projectresponsibilities" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_projectresponsibilities_org" ON public."projectresponsibilities" (organization);
CREATE INDEX IF NOT EXISTS "idx_projectresponsibilities_status" ON public."projectresponsibilities" (status);
CREATE INDEX IF NOT EXISTS "idx_projectresponsibilities_doc_gin" ON public."projectresponsibilities" USING GIN (doc);

-- Model: ProjectRole -> Table: projectroles
CREATE TABLE IF NOT EXISTS public."projectroles" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."projectroles" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_projectroles_org" ON public."projectroles" (organization);
CREATE INDEX IF NOT EXISTS "idx_projectroles_doc_gin" ON public."projectroles" USING GIN (doc);

-- Model: Reimbursement -> Table: reimbursements
CREATE TABLE IF NOT EXISTS public."reimbursements" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."reimbursements" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_reimbursements_org" ON public."reimbursements" (organization);
CREATE INDEX IF NOT EXISTS "idx_reimbursements_status" ON public."reimbursements" (status);
CREATE INDEX IF NOT EXISTS "idx_reimbursements_doc_gin" ON public."reimbursements" USING GIN (doc);

-- Model: Resignation -> Table: resignations
CREATE TABLE IF NOT EXISTS public."resignations" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."resignations" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_resignations_org" ON public."resignations" (organization);
CREATE INDEX IF NOT EXISTS "idx_resignations_status" ON public."resignations" (status);
CREATE INDEX IF NOT EXISTS "idx_resignations_doc_gin" ON public."resignations" USING GIN (doc);

-- Model: RestrictedHolidayUsage -> Table: restrictedholidayusages
CREATE TABLE IF NOT EXISTS public."restrictedholidayusages" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  employee TEXT,
  date TIMESTAMPTZ,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."restrictedholidayusages" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_restrictedholidayusages_org" ON public."restrictedholidayusages" (organization);
CREATE INDEX IF NOT EXISTS "idx_restrictedholidayusages_doc_gin" ON public."restrictedholidayusages" USING GIN (doc);

-- Model: RfidScan -> Table: rfidscans
CREATE TABLE IF NOT EXISTS public."rfidscans" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."rfidscans" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_rfidscans_org" ON public."rfidscans" (organization);
CREATE INDEX IF NOT EXISTS "idx_rfidscans_doc_gin" ON public."rfidscans" USING GIN (doc);

-- Model: Session -> Table: sessions
CREATE TABLE IF NOT EXISTS public."sessions" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  user_id TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."sessions" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_sessions_org" ON public."sessions" (organization);
CREATE INDEX IF NOT EXISTS "idx_sessions_doc_gin" ON public."sessions" USING GIN (doc);

-- Model: Shift -> Table: shifts
CREATE TABLE IF NOT EXISTS public."shifts" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."shifts" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_shifts_org" ON public."shifts" (organization);
CREATE INDEX IF NOT EXISTS "idx_shifts_doc_gin" ON public."shifts" USING GIN (doc);

-- Model: Subscription -> Table: subscriptions
CREATE TABLE IF NOT EXISTS public."subscriptions" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."subscriptions" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_subscriptions_org" ON public."subscriptions" (organization);
CREATE INDEX IF NOT EXISTS "idx_subscriptions_status" ON public."subscriptions" (status);
CREATE INDEX IF NOT EXISTS "idx_subscriptions_doc_gin" ON public."subscriptions" USING GIN (doc);

-- Model: Task -> Table: tasks
CREATE TABLE IF NOT EXISTS public."tasks" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."tasks" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_tasks_org" ON public."tasks" (organization);
CREATE INDEX IF NOT EXISTS "idx_tasks_status" ON public."tasks" (status);
CREATE INDEX IF NOT EXISTS "idx_tasks_doc_gin" ON public."tasks" USING GIN (doc);

-- Model: TeamMember -> Table: teammembers
CREATE TABLE IF NOT EXISTS public."teammembers" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."teammembers" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_teammembers_org" ON public."teammembers" (organization);
CREATE INDEX IF NOT EXISTS "idx_teammembers_doc_gin" ON public."teammembers" USING GIN (doc);

-- Model: Ticket -> Table: tickets
CREATE TABLE IF NOT EXISTS public."tickets" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  user_id TEXT,
  status TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."tickets" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_tickets_org" ON public."tickets" (organization);
CREATE INDEX IF NOT EXISTS "idx_tickets_status" ON public."tickets" (status);
CREATE INDEX IF NOT EXISTS "idx_tickets_doc_gin" ON public."tickets" USING GIN (doc);

-- Model: Token -> Table: tokens
CREATE TABLE IF NOT EXISTS public."tokens" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  user_id TEXT,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."tokens" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_tokens_org" ON public."tokens" (organization);
CREATE INDEX IF NOT EXISTS "idx_tokens_doc_gin" ON public."tokens" USING GIN (doc);

-- Model: User -> Table: users
CREATE TABLE IF NOT EXISTS public."users" (
  id TEXT PRIMARY KEY,
  organization TEXT,
  email TEXT,
  employee_id TEXT,
  status TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  doc JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "idx_users_org" ON public."users" (organization);
CREATE INDEX IF NOT EXISTS "idx_users_status" ON public."users" (status);
CREATE INDEX IF NOT EXISTS "idx_users_email" ON public."users" (email);
CREATE INDEX IF NOT EXISTS "idx_users_empid" ON public."users" (employee_id);
CREATE INDEX IF NOT EXISTS "idx_users_doc_gin" ON public."users" USING GIN (doc);

NOTIFY pgrst, 'reload schema';
