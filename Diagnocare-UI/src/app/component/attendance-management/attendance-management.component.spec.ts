import { DeferBlockBehavior, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';

import { Role, RoleId } from 'src/app/constant/enums';
import { TokenService } from 'src/app/core/interceptors/token.service';
import { AttendanceManagementComponent } from './attendance-management.component';

describe('AttendanceManagementComponent', () => {
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let router: jasmine.SpyObj<Router>;

  function create(roles: RoleId[], tab?: string) {
    query = new BehaviorSubject(convertToParamMap(tab ? { tab } : {}));
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    TestBed.configureTestingModule({
      imports: [AttendanceManagementComponent],
      // Sections stay as placeholders: this spec is about which sections exist, not their content,
      // and a hidden section must never be created (it would call the API).
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        { provide: TokenService, useValue: { getUserRoles: () => roles, isSuperAdmin: () => roles.includes(Role.Super_Admin.id) } },
        { provide: ActivatedRoute, useValue: { queryParamMap: query.asObservable() } },
        { provide: Router, useValue: router },
      ],
    });
    const fixture = TestBed.createComponent(AttendanceManagementComponent);
    fixture.detectChanges();
    return fixture;
  }

  const tabLabels = (f: ReturnType<typeof create>) =>
    Array.from(f.nativeElement.querySelectorAll('[role=tab]') as NodeListOf<HTMLElement>).map(b => b.textContent!.trim());

  it('shows a staff member only their own sections', () => {
    const f = create([Role.Receptionist.id]);
    expect(tabLabels(f)).toEqual(['My attendance', 'My requests']);
    expect(f.componentInstance.tab).toBe('mine');
  });

  it('shows an Admin admin and kiosk sections but not the register', () => {
    const f = create([Role.Admin.id]);
    expect(tabLabels(f)).toEqual(['My attendance', 'My requests', 'Face & GPS admin', 'Kiosk links']);
  });

  it('shows the Super Admin every section, with review wording for requests', () => {
    const f = create([Role.Super_Admin.id]);
    expect(tabLabels(f)).toEqual(['My attendance', 'Requests', 'Attendance register', 'Face & GPS admin', 'Kiosk links']);
  });

  it('opens the section named in ?tab=', () => {
    const f = create([Role.Super_Admin.id], 'kiosks');
    expect(f.componentInstance.tab).toBe('kiosks');
  });

  it('refuses a section the user may not open and falls back to their first one', () => {
    const f = create([Role.Doctor.id], 'kiosks');
    expect(f.componentInstance.tab).toBe('mine');
    expect(tabLabels(f)).not.toContain('Kiosk links');
  });

  it('follows ?tab= changes made by links inside the page', () => {
    const f = create([Role.Admin.id]);
    query.next(convertToParamMap({ tab: 'kiosks' }));
    expect(f.componentInstance.tab).toBe('kiosks');
  });

  it('records the chosen tab in the address', () => {
    const f = create([Role.Admin.id]);
    (f.nativeElement.querySelectorAll('[role=tab]')[2] as HTMLElement).click();
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { tab: 'admin' }, replaceUrl: true }));
  });

  it('says so when the user has no attendance access', () => {
    const f = create([]);
    expect(tabLabels(f)).toEqual([]);
    expect(f.nativeElement.textContent).toContain('You do not have access to attendance.');
  });
});
