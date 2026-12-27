import { Role, RoleId } from 'src/app/constant/enums';

/** The sections of the Attendance Management page. */
export type AttendanceTab = 'mine' | 'requests' | 'register' | 'admin' | 'kiosks';

const ALL_STAFF: readonly RoleId[] = [
  Role.Super_Admin.id, Role.Admin.id, Role.Assistant.id, Role.Receptionist.id, Role.Doctor.id, Role.Collection_Boy.id,
];
const ADMINS: readonly RoleId[] = [Role.Admin.id, Role.Super_Admin.id];

/**
 * Who may open each section: the one table the page, its route guard and the menu all read.
 *
 * Each entry mirrors the API policy that guards the section's endpoints, so a tab is never shown
 * to someone whose every call would come back 403. The API remains the real control.
 *
 *   mine      own today/week/month, face     AttendanceCheckIn (Bearer; no punch, kiosk-only), GetMyWeekly/GetMyMonthly: AllStaffRoles
 *             registration, exception and
 *             missing check-out requests
 *   requests  raise / track own requests     requests/mine…: AllStaffRoles. Reviewing (approve / reject) is
 *                                            SuperAdminOnly; RequestsListComponent shows those actions to the
 *                                            Super Admin only.
 *   register  everyone's attendance grid     GetWeekly / GetMonthly / Add / Update / Delete: SuperAdminOnly.
 *                                            An Admin is an employee here, so they cannot approve themselves.
 *   admin     face + GPS dashboard, reports, AttendanceAdmin / AttendanceSetup / FaceEnrollment:
 *             exceptions, locations, faces   AttendanceCorrection, AdminOrSuperAdmin (self-approval refused
 *                                            by AttendanceExceptionService)
 *   kiosks    kiosk links                    KioskManagement: AdminOrSuperAdmin
 */
export const ATTENDANCE_TAB_ROLES: Readonly<Record<AttendanceTab, readonly RoleId[]>> = {
  mine:     ALL_STAFF,
  requests: ALL_STAFF,
  register: [Role.Super_Admin.id],
  admin:    ADMINS,
  kiosks:   ADMINS,
};

/** Display order. */
export const ATTENDANCE_TAB_ORDER: readonly AttendanceTab[] = ['mine', 'requests', 'register', 'admin', 'kiosks'];

/** Every role that can open the page at all (the route guard). */
export const ATTENDANCE_PAGE_ROLES: RoleId[] =
  [...new Set(ATTENDANCE_TAB_ORDER.flatMap(t => ATTENDANCE_TAB_ROLES[t]))];

/** The sections a user holding `roles` may see, in display order. */
export function visibleAttendanceTabs(roles: readonly RoleId[]): AttendanceTab[] {
  return ATTENDANCE_TAB_ORDER.filter(t => ATTENDANCE_TAB_ROLES[t].some(r => roles.includes(r)));
}
