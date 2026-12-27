import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { FaceCaptureComponent } from './face-capture.component';

/** The poses asked for during enrolment: a few angles and an expression, so later matches are robust. */
export const ENROL_STEPS: readonly string[] = [
  'Look straight at the camera with a neutral face.',
  'Turn your head slightly to the LEFT.',
  'Turn your head slightly to the RIGHT.',
  'Look straight at the camera and SMILE.',
  'Tilt your chin slightly UP.',
];

export interface FaceEnrolSubmission { images: string[]; consentGiven: boolean; }

/**
 * Guided face enrolment: consent first, then one photo per pose. Each photo is only taken while the
 * detector sees exactly one well-placed face (see FaceCaptureComponent "enrol" mode). The server
 * checks every photo again, refuses mixed identities and faces already registered to someone else,
 * and stores only an encrypted template — never the photos.
 */
@Component({
  selector: 'app-face-enrol-panel',
  standalone: true,
  imports: [CommonModule, FormsModule, FaceCaptureComponent],
  template: `
  <div class="fep">
    <ng-container *ngIf="!consentGiven">
      <h4>Biometric consent</h4>
      <p class="fep-small">
        Your face will be used only to confirm your identity when you mark attendance{{ subjectName ? ' (' + subjectName + ')' : '' }}.
        Photos are not kept: a mathematical template is created, encrypted and stored. You can ask for it to be deleted at any time,
        and attendance can then be recorded by an approved exception instead.
      </p>
      <label class="fep-check">
        <input type="checkbox" [(ngModel)]="consentTick">
        <span>{{ consentText }}</span>
      </label>
      <div class="fep-actions">
        <button type="button" class="fep-primary" [disabled]="!consentTick" (click)="consentGiven = true">Continue</button>
        <button type="button" class="fep-link" (click)="cancelled.emit()">Cancel</button>
      </div>
    </ng-container>

    <ng-container *ngIf="consentGiven">
      <ol class="fep-steps" aria-label="Enrolment steps">
        <li *ngFor="let s of steps; let i = index" [class.done]="i < images.length" [class.current]="i === images.length">
          <span class="fep-dot">{{ i < images.length ? '✓' : i + 1 }}</span>
        </li>
      </ol>
      <p class="fep-instruction" *ngIf="images.length < steps.length" role="status">
        Step {{ images.length + 1 }} of {{ steps.length }}: <strong>{{ steps[images.length] }}</strong>
      </p>

      <app-face-capture *ngIf="images.length < steps.length && !busy" mode="enrol"
                        [captureLabel]="'Capture step ' + (images.length + 1)"
                        (photoReady)="onPhoto($event)"></app-face-capture>

      <div class="fep-thumbs" *ngIf="images.length">
        <img *ngFor="let img of images" [src]="img" alt="Captured enrolment photo">
      </div>

      <div class="fep-actions">
        <button type="button" class="fep-primary" *ngIf="images.length >= steps.length"
                [disabled]="busy" (click)="submit()">{{ busy ? 'Saving…' : 'Save face' }}</button>
        <button type="button" class="fep-link" *ngIf="images.length" [disabled]="busy" (click)="images = []">Start again</button>
        <button type="button" class="fep-link" [disabled]="busy" (click)="cancelled.emit()">Cancel</button>
      </div>
    </ng-container>
  </div>
  `,
  styles: [`
    .fep{display:flex;flex-direction:column;gap:10px}
    .fep h4{margin:0}
    .fep-small{font-size:.86rem;color:#445}
    .fep-check{display:flex;gap:8px;align-items:flex-start;font-size:.9rem}
    .fep-check input{width:22px;height:22px;flex:none;margin-top:2px}
    .fep-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
    .fep-primary{background:#1a7f4b;color:#fff;border:0;border-radius:10px;min-height:46px;padding:0 20px;font-size:1rem}
    .fep-primary[disabled]{opacity:.5}
    .fep-link{background:none;border:0;color:#1a5fb4;text-decoration:underline;min-height:40px}
    .fep-steps{display:flex;gap:8px;list-style:none;padding:0;margin:0}
    .fep-dot{display:inline-flex;width:30px;height:30px;border-radius:50%;align-items:center;justify-content:center;background:#e6eaf0;font-weight:600}
    .fep-steps li.done .fep-dot{background:#1a7f4b;color:#fff}
    .fep-steps li.current .fep-dot{outline:3px solid #1a5fb4}
    .fep-instruction{margin:0;font-size:1rem}
    .fep-thumbs{display:flex;gap:6px;flex-wrap:wrap}
    .fep-thumbs img{width:64px;height:64px;object-fit:cover;border-radius:8px;transform:scaleX(-1)}
  `],
})
export class FaceEnrolPanelComponent {
  /** Shown in the consent text when an administrator enrols someone else. */
  @Input() subjectName = '';
  @Input() consentText = 'I agree to my face template being used to verify my attendance.';
  /** The parent sets this while the request is in flight. */
  @Input() busy = false;
  @Output() submitted = new EventEmitter<FaceEnrolSubmission>();
  @Output() cancelled = new EventEmitter<void>();

  readonly steps = ENROL_STEPS;
  consentTick = false;
  consentGiven = false;
  images: string[] = [];

  onPhoto(photo: string): void {
    if (this.images.length < this.steps.length) this.images = [...this.images, photo];
  }

  submit(): void {
    if (this.images.length < this.steps.length || this.busy) return;
    this.submitted.emit({ images: this.images, consentGiven: this.consentGiven });
  }

  /** Lets the parent start over after the server refused the photos. */
  reset(): void { this.images = []; }
}
