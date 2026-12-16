import { z } from "zod";

export const ranks = ["S", "B", "C", "D", "E"] as const;
export const rankLabels = {
  S: "Exceptional company", B: "Great company", C: "Good company",
  D: "Trénink pohovorů", E: "Nevhodné",
};
export const budgets = [25, 50, 75, 100] as const;
export type Budget = (typeof budgets)[number];

export const cvVariants = ["full-stack-en", "full-stack-cs", "backend-en", "backend-cs"] as const;
export const cvVariantSchema = z.enum(cvVariants);
export type CvVariant = z.infer<typeof cvVariantSchema>;
export const cvLabels: Record<CvVariant, string> = {
  "full-stack-en": "Full-Stack · English", "full-stack-cs": "Full-Stack · Czech",
  "backend-en": "Backend · English", "backend-cs": "Backend · Czech",
};
export const cvUploadLimit = 10 * 1024 * 1024;

export const applicationStatuses = ["active", "waiting-for-reply", "declined"] as const;
export const applicationStatusSchema = z.enum(applicationStatuses);
export type ApplicationStatus = z.infer<typeof applicationStatusSchema>;
export const applicationStatusLabels: Record<ApplicationStatus, string> = {
  active: "Active", "waiting-for-reply": "Waiting for reply", declined: "Declined",
};

export function isApplicationStatus(status: Job["status"]): status is ApplicationStatus {
  return applicationStatuses.some((value) => value === status);
}

export function replyWindowExpired(appliedAt: string | undefined, now: number) {
  return appliedAt !== undefined && Date.parse(appliedAt) + 14 * 24 * 60 * 60 * 1000 <= now;
}

export const httpsUrl = z.url({ protocol: /^https$/ }).max(2048);
const shortText = z.string().trim().max(250);
export const classificationSchema = z.strictObject({
  rank: z.enum(ranks),
  company: shortText,
  position: shortText,
  location: shortText,
  seniority: shortText,
  languages: z.array(shortText).max(25),
  technologies: z.array(shortText).max(25),
  summary: z.string().trim().min(1).max(900),
  advantages: z.array(z.string().trim().max(350)).max(5),
  disadvantages: z.array(z.string().trim().max(350)).max(5),
});
export type Classification = z.infer<typeof classificationSchema>;
export const jobEditSchema = classificationSchema.partial().extend({
  notes: z.string().max(6000).optional(),
  url: httpsUrl.optional(),
  applicationUrl: httpsUrl.nullable().optional(),
});

export const settingsSchema = z.strictObject({
  searchUrl: z.string().trim().min(1).max(8192),
  classificationModel: z.string().min(1).max(150).nullable(),
  dailyApplications: z.number().int().min(1).max(1000),
  dailySwipes: z.number().int().min(1).max(1000),
  timezone: z.string().refine((value) => {
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
    catch { return false; }
  }, "Enter an IANA timezone such as Europe/Budapest."),
});
export type Settings = z.infer<typeof settingsSchema>;

export type Job = Omit<Classification, "rank"> & {
  id: string;
  url: string;
  applicationUrl: string | null;
  rank: Classification["rank"] | null;
  notes: string;
  addedAt: string;
  classifiedAt?: string;
  swipedAt?: string;
  appliedAt?: string;
  status: "needs-details" | "unclassified" | "ready" | "not-interested" | "to-apply" | "applied" | ApplicationStatus;
};

export type SentApplication = Pick<Job, "id" | "position" | "company" | "url" | "appliedAt"> & { canWaitForReply: boolean };

export interface Draft {
  status: "queued" | "working" | "ready" | "error";
  coverLetter: string;
  questions: string;
  answers: { question: string; answer: string }[];
  missing: string[];
  cvVariant?: CvVariant;
  cvOnly?: boolean;
  error?: string;
}

export const profileSchema = z.strictObject({
  fields: z.record(z.string().trim().min(1).max(100), z.string().max(500)),
  background: z.string().max(20_000),
});
export type Profile = z.infer<typeof profileSchema>;

export interface Scan {
  phase: "idle" | "backlog" | "search" | "complete" | "error";
  budget: Budget;
  attempted: number;
  imported: number;
  classified: number;
  needsDetails: number;
  errors: number;
  message?: string;
}

export interface Model {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface Dashboard {
  settings: Settings;
  total: number;
  swiped: number;
  today: { swiped: number; applied: number };
  scan: Scan;
  review: Job[];
  applications: { job: Job; draft?: Draft }[];
  sentApplications: Record<ApplicationStatus, SentApplication[]>;
  availableCvs: CvVariant[];
  primaryCv: CvVariant | null;
  primaryCvWarning?: string;
  needsDetails: Job[];
  git: { pending: boolean; error?: string };
}

export type Preferences = { markdown: string; coverLetter: string; profile: Profile };

export function scanRunning(scan: Scan) {
  return scan.phase === "backlog" || scan.phase === "search";
}
