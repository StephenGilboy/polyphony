// Fermata's D1 store (FER-0002, D-245): the functions FER-0003, FER-0004,
// FER-0005, FER-0007 and FER-0010 call. Prepared statements with bound
// values only.
export { type D1Database, type D1PreparedStatement, type StoreFailure, type Stored } from "./d1.ts";
export { recordSubject } from "./subjects.ts";
export { GRANTS_HISTORY_MAX, appendAudit, auditStatement, grantEnded, grantedEntry, grantsHistory, ownerDenialsSince, readAudit, recordGranted } from "./audit.ts";
export { lastUsedOf, recordLastUsed } from "./last-used.ts";
export { type GrantStanding, grantStanding, lockdownRead, lockdownSwitch, markLockdownAlerted, unalertedLockdownRows } from "./lockdown.ts";
export { refreshTokenRetired, retireRefreshToken } from "./retired_refresh_tokens.ts";
export {
  type GrantTimesRow,
  SUBJECT_GRANTS_MAX,
  type SubjectCandidate,
  deleteDueAuditEntries,
  deleteDueGrantsSessions,
  deleteDueOwnerConfirmations,
  deleteDueOwnerHeldRequests,
  deleteDueOwnerSessions,
  deleteDuePendingOwnerGrants,
  deleteDueRetiredRefreshTokens,
  deleteDueSignInLinks,
  deleteDueSubject,
  subjectCandidates,
  subjectGrantTimes,
} from "./retention.ts";
export {
  type ConsumedLink,
  type LinkLimit,
  type LinkStored,
  type ReadLink,
  type SignInLinkRecord,
  type SignInLinkRequest,
  consumeSignInLink,
  consumeSignInLinkFrom,
  insertSignInLink,
  insertSignInLinkRequest,
  insertSignInLinkUnderLimit,
  readSignInLink,
} from "./sign-in-links.ts";
export { type GrantsSession, type GrantsSessionRecord, consumeGrantsLinkFrom, deleteGrantsSession, endOtherGrantsSessions, insertGrantsLinkUnderLimit, insertGrantsSession, ownerVerifiedSession, readGrantsSession, subjectsWithEmail } from "./grants.ts";
export { type Guess, type GuessRequest, type Commit, type Spend, commitOwnerCode, lastUsedStep, reserveOwnerGuess } from "./owner_codes.ts";
export { type BackupFound, anyBackupHashStored, findBackupCode, replaceBackupSet, unspentBackupCodes } from "./owner_backup.ts";
export { type LiveEnrolment, type NewEnrolment, type PendingEnrolment, confirmEnrolment, insertPendingEnrolment, readLiveEnrolment, readPendingEnrolment } from "./owner_totp.ts";
export {
  type EndedPending,
  type Hold,
  type PendingOwnerGrantRecord,
  type Release,
  type StalePending,
  type StoredPendingOwnerGrant,
  endPendingOwnerGrant,
  endStalePendingOwnerGrants,
  holdPendingOwnerGrant,
  readPendingOwnerGrant,
  releasePendingOwnerGrant,
} from "./pending_owner_grants.ts";
export { type DueDigest, addOwnerAlertLine, claimDueOwnerDigests, openOwnerAlertWindow, unclaimOwnerDigest } from "./owner_alerts.ts";
export { type ConfirmationKey, type NewConfirmation, type StoredConfirmation, confirmStatements, endConfirmation, openConfirmation, readConfirmation, useConfirmation } from "./owner_confirmations.ts";
export { type FinishedRequest, type HeldRequestKey, type NewHeldRequest, type OpenHeldRequest, commitHeldRequest, countInboxMail, countInboxTry, endHeldRequest, enrolledByRequest, enrolmentRequestStands, finishHeldRequest, holdRequest, readHeldRequest } from "./owner_held_requests.ts";
export { type NewOwnerSession, type OwnerSessionRead, endBrowserSessions, endOtherOwnerSessions, ownerSessionSeen, readOwnerSession, startOwnerSession } from "./owner_sessions.ts";
export { forgetSubject } from "./forget.ts";
export { safetyFacts } from "./safety_log.ts";
export { type DueVolumeAlert, type VolumeCount, claimVolumeAlert, countSignInLinks, markVolumeAlertSent, recordVolumeJump } from "./sign_in_volume.ts";
export { type NoticeToMail, claimNoticeMail, dueNotices, grantNames, insertNotice, noticesTold, releaseNoticeMail, settleNotice } from "./owner_notices.ts";
