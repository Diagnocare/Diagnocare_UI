import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

import { getDiagnocareApiUrl } from 'src/app/shared/api-base-url.util';
import { controllerEndpoints } from 'src/app/constant/constants';
import { SKIP_ERROR_TOAST_HEADER } from 'src/app/core/interceptors/error.interceptor';

// ── Models ─────────────────────────────────────────────────────────────────

export interface GpsLocationOption {
  locationId: number; name: string; latitude: number; longitude: number;
  radiusMetres: number; isPrimary: boolean;
  /** 1 = Office, 2 = Field */
  locationType: number;
}

export interface GpsToday {
  fullName: string; date: string; dayName: string;
  shiftName?: string; shiftStart?: string; shiftEnd?: string;
  hasCheckedIn: boolean; hasCheckedOut: boolean;
  checkInAt?: string; checkOutAt?: string;
  lateMinutes: number; workedMinutes?: number;
  displayStatusLabel: string;
  canCheckIn: boolean; canCheckOut: boolean; blockedReason?: string;
  locations: GpsLocationOption[];
}


/** The kiosk's signed liveness instruction. (Attendance is punched only at a kiosk.) */
export interface FaceChallenge { challenge: string; type: 'Blink'; expiresInSeconds: number; }

export interface FaceSelfStatus {
  available: boolean; onRoster?: boolean; unavailableReason?: string; enrolled: boolean; enrolledAt?: string;
  deletionRequestedAt?: string; minPhotos: number;
}

export interface AttendanceMethods {
  /** No longer used: the personal-device check-in it switched was removed. Sent back unchanged. */
  geofenceEnabled: boolean;
  faceKioskEnabled: boolean;
  /** Read only: false until face verification is set up. */
  faceKioskAvailable: boolean;
}

export interface FaceEnrolmentStaff {
  userId: number; fullName: string; isEnrolled: boolean; enrolledAt?: string;
  consentGiven?: boolean; deletionRequestedAt?: string;
}

export interface FaceAttempt {
  attemptId: number; userId: number; employeeName?: string; capturedAt: string; action: string; decision: string;
  failureReason?: string; faceDetected: boolean; match: string; liveness: string; matchScore?: number; deviceId?: number;
}
export interface FaceEnrolmentList { available: boolean; staff: FaceEnrolmentStaff[]; }

/** A kiosk punch: no employee ID. The server recognises the face and decides check-in or check-out. */
export interface FaceIdentifyRequest {
  frames: string[]; challenge: string; idempotencyKey: string;
  /** The signed pass from the kiosk's one location check; no raw coordinates are sent. */
  locationPass: string;
}
export interface FacePunchResult {
  success: boolean; decision?: number; failureReason: number; message: string;
  /** The recognised employee; absent when nobody was recognised. action: 1 = check in, 2 = check out. */
  fullName?: string; userId?: number; position?: string; action?: number;
  recordedAt?: string; lateMinutes: number; workedMinutes?: number;
  /** True when nothing has been recorded yet: the employee must confirm `action` with `confirmationToken`. */
  requiresConfirmation?: boolean; confirmationToken?: string; confirmTimeoutSeconds?: number;
  /** 1 = not checked in, 2 = checked in, 3 = checked out. */
  currentStatus?: number; checkInAt?: string;
}
export interface FaceConfirmRequest { confirmationToken: string; locationPass: string; }

export interface GpsExceptionCreate {
  exceptionType: number; action: number; locationId: number; reason: string;
  latitude?: number | null; longitude?: number | null; accuracyMetres?: number | null;
}

export interface GpsExceptionResult { success: boolean; message: string; exceptionId?: number; }

export interface GpsException {
  exceptionId: number; userId: number; fullName: string; attendanceDate: string;
  exceptionType: number; exceptionTypeLabel: string; action: number; actionLabel: string;
  requestedAt: string; locationName?: string;
  claimedLatitude?: number; claimedLongitude?: number; claimedAccuracyMetres?: number;
  claimedDistanceMetres?: number; reason: string; status: number; statusLabel: string;
  reviewedByName?: string; reviewedAt?: string; reviewNote?: string; isOverdue: boolean;
}

/**
 * A past day with a check-in and no check-out (Docs/attendance-rules.md in the API).
 * status: 1 Action needed · 2 Pending · 3 Approved · 4 Auto Approved · 5 Rejected · 6 Half Day (not applied) · 7 Closed.
 * The …SecondsLeft values come from the server's clock, so a countdown does not depend on this device's clock.
 */
export interface MissingCheckOut {
  missingCheckOutId: number; userId: number; fullName: string;
  attendanceDate: string; checkInTime: string;
  status: number; statusLabel: string;
  applyBy: string; applySecondsLeft?: number; canApply: boolean;
  requestedCheckOutTime?: string; reason?: string; submittedAt?: string;
  decideBy?: string; decideSecondsLeft?: number;
  decidedByName?: string; decidedAt?: string; approvalType?: number; decisionNote?: string;
  previousStatus?: string; newStatus?: string; newCheckOutTime?: string; newWorkedMinutes?: number;
}
export interface MissingCheckOutResult { success: boolean; message: string; missingCheckOutId?: number; }

/** Missing check-out case statuses, as the API numbers them. */
export const MissingCheckOutStatus = {
  AwaitingRequest: 1, Pending: 2, Approved: 3, AutoApproved: 4, Rejected: 5, AutoHalfDay: 6, Closed: 7,
} as const;

export interface GpsDashboard {
  date: string; isHoliday: boolean; holidayName?: string;
  totalEmployees: number; present: number; absent: number; late: number; halfDay: number;
  onLeave: number; notMarked: number; currentlyWorking: number; missingCheckOut: number;
  pendingExceptions: number; flaggedLocations: number;
  office: { present: number; late: number; currentlyWorking: number };
  field: { present: number; late: number; currentlyWorking: number };
  byLocation: { locationId: number; name: string; locationType: number; checkedIn: number; currentlyWorking: number }[];
}

export interface GpsDailyRow {
  date: string; fullName: string; status: string; location?: string; locationType?: string;
  checkIn?: string; checkOut?: string; lateMinutes: number; workedMinutes?: number;
  method: string; flagged: boolean;
}

export interface GpsMonthlyRow {
  userId: number; fullName: string; workingDays: number; presentDays: number; halfDays: number;
  absentDays: number; lateDays: number; missingCheckOutDays: number; totalWorkedMinutes: number; flaggedDays: number;
}

export interface GpsMonthlyReport { year: number; month: number; monthLabel: string; holidayCount: number; rows: GpsMonthlyRow[]; }

export interface GpsLocation {
  locationId: number; name: string; address?: string; latitude: number; longitude: number;
  radiusMetres: number; usingDefaultRadius?: boolean; isActive: boolean;
  locationType: number; assignedEmployeeCount?: number;
}

export interface GpsDevice {
  deviceId: number; userId: number; fullName: string; isKiosk: boolean; locationName?: string;
  label?: string; expiresAt: string; isActive: boolean; lastUsedAt?: string;
  canVerifyFaces?: boolean;
}

/** 1 = Active, 2 = Inactive, 3 = Revoked. */
export interface Kiosk {
  kioskId: number; name: string; locationId?: number; locationName?: string; radiusMetres: number;
  status: number; createdAt: string; expiresAt: string; lastActiveAt?: string;
  deviceInfo?: string; deviceBound: boolean; hasLink: boolean;
  lastLatitude?: number; lastLongitude?: number; lastAccuracyMetres?: number; lastLocationAt?: string;
  revokedReason?: string;
}
export interface KioskLink { kioskId: number; path: string; }
export interface KioskHistoryItem {
  at: string; userId: number; employeeName?: string; action: string; success: boolean; failureReason?: string;
}
export interface KioskInfo {
  name: string; locationName?: string; radiusMetres: number; maxAccuracyMetres: number;
  faceAvailable: boolean; faceUnavailableReason?: string;
}
export interface KioskLocationResult {
  verified: boolean; distanceMetres?: number; radiusMetres: number; message: string;
  /** When verified: server-signed proof of this check, sent with each punch until it expires. Memory only. */
  locationPass?: string; passExpiresInSeconds?: number;
}

const DEVICE_HEADER = 'X-Attendance-Device';
const INSTALLATION_HEADER = 'X-Kiosk-Installation';
const INSTALLATION_KEY = 'attendance.kioskInstallation';

/** A random id this browser makes once; the server binds a kiosk link to the first browser that uses it. */
export function kioskInstallationId(): string {
  let id = localStorage.getItem(INSTALLATION_KEY);
  if (!id || id.length < 16) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    id = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(INSTALLATION_KEY, id);
  }
  return id;
}

/** apiPath() ends in a slash and every call below adds its own, which made "//" URLs the API answers with 404. */
const trimSlash = (url: string): string => url.replace(/\/+$/, "");

@Injectable({ providedIn: 'root' })
export class GpsAttendanceService {
  private readonly checkIn = trimSlash(getDiagnocareApiUrl() + controllerEndpoints.attendanceCheckIn);
  private readonly admin = trimSlash(getDiagnocareApiUrl() + controllerEndpoints.attendanceAdmin);
  private readonly setup = trimSlash(getDiagnocareApiUrl() + controllerEndpoints.attendanceSetup);
  private readonly faces = trimSlash(getDiagnocareApiUrl() + controllerEndpoints.faceEnrollment);
  private readonly faceKiosk = trimSlash(getDiagnocareApiUrl() + controllerEndpoints.faceKiosk);
  private readonly kiosks = trimSlash(getDiagnocareApiUrl() + controllerEndpoints.kioskManagement);

  constructor(private http: HttpClient) {}

  // ── Employee ────────────────────────────────────────────────────────────
  getToday(): Observable<GpsToday> { return this.http.get<GpsToday>(`${this.checkIn}/today`); }

  faceStatus(): Observable<FaceSelfStatus> { return this.http.get<FaceSelfStatus>(`${this.checkIn}/face-status`); }

  /** The employee enrols their own face; the server refuses without consent. */
  enrolOwnFace(images: string[], consentGiven: boolean): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(`${this.checkIn}/face-enroll`, { images, consentGiven });
  }

  requestOwnFaceDeletion(): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(`${this.checkIn}/face-deletion-request`, {});
  }

  createException(body: GpsExceptionCreate): Observable<GpsExceptionResult> {
    return this.http.post<GpsExceptionResult>(`${this.checkIn}/exceptions`, body);
  }

  myExceptions(): Observable<GpsException[]> { return this.http.get<GpsException[]>(`${this.checkIn}/exceptions/mine`); }

  cancelException(id: number): Observable<GpsExceptionResult> {
    return this.http.post<GpsExceptionResult>(`${this.checkIn}/exceptions/${id}/cancel`, {});
  }

  // ── Kiosk (reached through its link; no login) ──────────────────────────
  kioskInfo(token: string): Observable<KioskInfo> {
    return this.http.get<KioskInfo>(`${this.faceKiosk}/info`, { headers: this.device(token) });
  }

  kioskLocationCheck(token: string, body: { latitude: number; longitude: number; accuracyMetres: number }): Observable<KioskLocationResult> {
    return this.http.post<KioskLocationResult>(`${this.faceKiosk}/location-check`, body, { headers: this.device(token) });
  }

  kioskChallenge(token: string): Observable<FaceChallenge> {
    return this.http.get<FaceChallenge>(`${this.faceKiosk}/challenge`, { headers: this.device(token) });
  }

  kioskIdentify(deviceToken: string, body: FaceIdentifyRequest): Observable<FacePunchResult> {
    return this.http.post<FacePunchResult>(`${this.faceKiosk}/identify`, body, { headers: this.device(deviceToken) });
  }

  kioskConfirm(deviceToken: string, body: FaceConfirmRequest): Observable<FacePunchResult> {
    return this.http.post<FacePunchResult>(`${this.faceKiosk}/confirm`, body, { headers: this.device(deviceToken) });
  }

  kioskCancel(deviceToken: string, body: { confirmationToken: string; timedOut: boolean }): Observable<void> {
    return this.http.post<void>(`${this.faceKiosk}/cancel`, body, { headers: this.device(deviceToken) });
  }

  private device(token: string): HttpHeaders {
    return new HttpHeaders({
      [DEVICE_HEADER]: token, [INSTALLATION_HEADER]: kioskInstallationId(), [SKIP_ERROR_TOAST_HEADER]: '1',
    });
  }

  // ── Admin ───────────────────────────────────────────────────────────────
  dashboard(date?: string): Observable<GpsDashboard> {
    return this.http.get<GpsDashboard>(`${this.admin}/dashboard`, { params: this.p({ date }) });
  }

  daily(date?: string, locationId?: number): Observable<GpsDailyRow[]> {
    return this.http.get<GpsDailyRow[]>(`${this.admin}/reports/daily`, { params: this.p({ date, locationId }) });
  }

  monthly(year: number, month: number): Observable<GpsMonthlyReport> {
    return this.http.get<GpsMonthlyReport>(`${this.admin}/reports/monthly`, { params: this.p({ year, month }) });
  }

  exportDaily(date: string, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${this.admin}/reports/daily/export`, { params: this.p({ date, format }), responseType: 'blob' });
  }

  exportMonthly(year: number, month: number, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${this.admin}/reports/monthly/export`, { params: this.p({ year, month, format }), responseType: 'blob' });
  }

  exceptions(status?: number): Observable<{ items: GpsException[]; totalCount: number }> {
    return this.http.get<{ items: GpsException[]; totalCount: number }>(
      `${this.admin}/exceptions`, { params: this.p({ status, pageSize: 100 }) });
  }

  approve(id: number, note?: string): Observable<GpsExceptionResult> {
    return this.http.post<GpsExceptionResult>(`${this.admin}/exceptions/${id}/approve`, { note });
  }

  reject(id: number, note: string): Observable<GpsExceptionResult> {
    return this.http.post<GpsExceptionResult>(`${this.admin}/exceptions/${id}/reject`, { note });
  }

  // ── Missing check-out ───────────────────────────────────────────────────
  myMissingCheckOuts(): Observable<MissingCheckOut[]> {
    return this.http.get<MissingCheckOut[]>(`${this.checkIn}/missing-check-out/mine`);
  }

  submitMissingCheckOut(id: number, checkOutTime: string, reason?: string): Observable<MissingCheckOutResult> {
    return this.http.post<MissingCheckOutResult>(`${this.checkIn}/missing-check-out/${id}/submit`, { checkOutTime, reason });
  }

  missingCheckOuts(status?: number): Observable<{ items: MissingCheckOut[]; totalCount: number }> {
    return this.http.get<{ items: MissingCheckOut[]; totalCount: number }>(
      `${this.admin}/missing-check-out`, { params: this.p({ status, pageSize: 100 }) });
  }

  missingCheckOutPendingCount(): Observable<{ count: number }> {
    return this.http.get<{ count: number }>(`${this.admin}/missing-check-out/pending-count`);
  }

  approveMissingCheckOut(id: number, note?: string): Observable<MissingCheckOutResult> {
    return this.http.post<MissingCheckOutResult>(`${this.admin}/missing-check-out/${id}/approve`, { note });
  }

  rejectMissingCheckOut(id: number, note: string): Observable<MissingCheckOutResult> {
    return this.http.post<MissingCheckOutResult>(`${this.admin}/missing-check-out/${id}/reject`, { note });
  }

  // ── Admin setup ─────────────────────────────────────────────────────────
  locations(): Observable<GpsLocation[]> {
    return this.http.get<GpsLocation[]>(`${this.setup}/locations`, { params: this.p({ includeInactive: true }) });
  }

  saveLocation(body: Partial<GpsLocation>): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(`${this.setup}/locations`, body);
  }

  methods(): Observable<AttendanceMethods> { return this.http.get<AttendanceMethods>(`${this.setup}/methods`); }

  saveMethods(body: AttendanceMethods): Observable<{ success: boolean; message: string }> {
    return this.http.put<{ success: boolean; message: string }>(`${this.setup}/methods`, body);
  }

  faceEnrolments(): Observable<FaceEnrolmentList> { return this.http.get<FaceEnrolmentList>(this.faces); }

  enrolFace(userId: number, images: string[], consentGiven: boolean): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(this.faces, { userId, images, consentGiven });
  }

  faceAttempts(from: string, to: string, failedOnly: boolean): Observable<FaceAttempt[]> {
    return this.http.get<FaceAttempt[]>(`${this.faces}/attempts`, { params: this.p({ from, to, failedOnly }) });
  }

  removeFace(userId: number): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(`${this.faces}/${userId}/deactivate`, {});
  }

  devices(): Observable<GpsDevice[]> { return this.http.get<GpsDevice[]>(`${this.setup}/devices`); }

  enrolDevice(body: { userId: number; isKiosk: boolean; locationId?: number; label?: string; canVerifyFaces?: boolean }):
    Observable<{ deviceId: number; token: string; expiresAt: string; message: string }> {
    return this.http.post<{ deviceId: number; token: string; expiresAt: string; message: string }>(`${this.setup}/devices`, body);
  }

  revokeDevice(id: number, reason: string): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(`${this.setup}/devices/${id}/revoke`, { reason });
  }

  // ── Kiosk management (administrators) ──────────────────────────────────
  kioskList(): Observable<Kiosk[]> { return this.http.get<Kiosk[]>(this.kiosks); }
  kioskCreate(name: string, locationId: number, validDays?: number): Observable<KioskLink> {
    return this.http.post<KioskLink>(this.kiosks, { name, locationId, validDays });
  }
  kioskUpdate(id: number, name: string, locationId: number): Observable<Kiosk> {
    return this.http.put<Kiosk>(`${this.kiosks}/${id}`, { name, locationId });
  }
  kioskLink(id: number): Observable<KioskLink> { return this.http.get<KioskLink>(`${this.kiosks}/${id}/link`); }
  kioskRegenerate(id: number): Observable<KioskLink> { return this.http.post<KioskLink>(`${this.kiosks}/${id}/regenerate`, {}); }
  kioskSetActive(id: number, active: boolean): Observable<void> { return this.http.post<void>(`${this.kiosks}/${id}/active`, { active }); }
  kioskRevoke(id: number, reason: string): Observable<void> { return this.http.post<void>(`${this.kiosks}/${id}/revoke`, { reason }); }
  kioskUnbind(id: number): Observable<void> { return this.http.post<void>(`${this.kiosks}/${id}/unbind`, {}); }
  kioskHistory(id: number, take = 100): Observable<KioskHistoryItem[]> {
    return this.http.get<KioskHistoryItem[]>(`${this.kiosks}/${id}/history`, { params: this.p({ take }) });
  }

  // ── Browser geolocation ─────────────────────────────────────────────────
  /**
   * One explicit, high-accuracy reading, taken only when asked for: nothing watches the
   * position in the background. The first fix a phone or tablet reports usually comes from
   * Wi-Fi or the cell network (often 100–200 m) and GPS refines it a few seconds later, so
   * this listens for up to `settleMs` and resolves with the most precise fix seen, early
   * once one is within `goodEnoughMetres`. `maximumAge: 0` forbids a cached fix.
   */
  getPosition(settleMs = 5000, goodEnoughMetres = 30): Promise<GeolocationPosition> {
    return new Promise((resolve, reject) => {
      if (!('geolocation' in navigator)) { reject({ code: 0, message: 'Geolocation is not supported by this browser.' }); return; }
      let best: GeolocationPosition | null = null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (err?: GeolocationPositionError) => {
        clearTimeout(timer); navigator.geolocation.clearWatch(id);
        if (best) resolve(best); else reject(err ?? { code: 3, message: 'Timed out waiting for a location.' });
      };
      const id = navigator.geolocation.watchPosition(
        pos => {
          if (!best || pos.coords.accuracy < best.coords.accuracy) best = pos;
          if (best.coords.accuracy <= goodEnoughMetres) done();
          else if (timer === undefined) timer = setTimeout(() => done(), settleMs);
        },
        err => { if (err.code === err.PERMISSION_DENIED || !best) done(err); },
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    });
  }

  private p(values: Record<string, string | number | boolean | undefined | null>): HttpParams {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(values)) {
      if (v !== undefined && v !== null && v !== '') params = params.set(k, String(v));
    }
    return params;
  }
}
