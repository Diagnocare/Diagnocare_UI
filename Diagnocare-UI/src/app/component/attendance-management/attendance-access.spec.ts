import { Role, RoleId } from 'src/app/constant/enums';
import { ATTENDANCE_PAGE_ROLES, visibleAttendanceTabs } from './attendance-access';

/**
 * The visibility rules, per role. Each expectation mirrors an API policy (see the table in
 * attendance-access.ts and AttendanceAuthorizationMatrixTests on the API side).
 */
describe('attendance access', () => {
  const staff: RoleId[] = [Role.Receptionist.id, Role.Assistant.id, Role.Doctor.id, Role.Collection_Boy.id];

  it('gives every staff role their own attendance and their own requests, nothing administrative', () => {
    for (const r of staff) {
      expect(visibleAttendanceTabs([r])).withContext(`role ${r}`).toEqual(['mine', 'requests']);
    }
  });

  it('gives an Admin face + GPS admin and kiosk links, but not the all-staff register (SuperAdminOnly)', () => {
    expect(visibleAttendanceTabs([Role.Admin.id])).toEqual(['mine', 'requests', 'admin', 'kiosks']);
  });

  it('gives the Super Admin every section', () => {
    expect(visibleAttendanceTabs([Role.Super_Admin.id])).toEqual(['mine', 'requests', 'register', 'admin', 'kiosks']);
  });

  it('adds nothing for a second, lesser role (Super Admin who is also a doctor)', () => {
    expect(visibleAttendanceTabs([Role.Super_Admin.id, Role.Doctor.id]))
      .toEqual(visibleAttendanceTabs([Role.Super_Admin.id]));
  });

  it('shows nothing without a recognised role', () => {
    expect(visibleAttendanceTabs([])).toEqual([]);
  });

  it('lets every role that can open a section through the route guard', () => {
    expect([...ATTENDANCE_PAGE_ROLES].sort()).toEqual(
      [Role.Receptionist.id, Role.Assistant.id, Role.Admin.id, Role.Super_Admin.id, Role.Collection_Boy.id, Role.Doctor.id].sort());
  });
});
