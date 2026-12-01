export type PlanType = 'free' | 'creator_monthly' | 'creator_yearly' | 'pro_monthly' | 'pro_yearly';

export type ExportJobStatus = 'pending' | 'encoding' | 'uploading' | 'finalizing' | 'completed' | 'failed' | 'cancelled';

/**
 * A project association for an export artifact, resolved server-side from
 * `project_export_refs` → `projects`. Export rows are completed artifacts, so
 * an association only ever exists after completion.
 */
export interface ExportProjectRef {
  projectId: string;
  projectName: string;
}

export interface StoredUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: string;
  plan: PlanType;
  planExpiresAt?: string;
  sessionVersion: number;
}

export interface ResetToken {
  tokenHash: string;
  email: string;
  expiresAt: string;
}

export interface ExportJobRecord {
  id: string;
  userId: string;
  configJson: string;
  status: ExportJobStatus;
  progress: number;
  stagingR2Key: string | null;
  resultR2Key: string | null;
  resultExportId: string | null;
  resultFileSize: number;
  errorMessage: string | null;
  retryCount: number;
  createdAt: string;
  startedAt: string | null;
  finalizingAt: string | null;
  completedAt: string | null;
}

export interface ExportRecord {
  id: string;
  userId: string;
  r2Key: string;
  platform: string;
  outputWidth: number;
  outputHeight: number;
  fileSize: number;
  mimeType: string;
  status: string;
  createdAt: string;
  jobId?: string | null;
  /** Projects this completed artifact is attached to (empty when unassociated). */
  projectRefs?: ExportProjectRef[];
}
