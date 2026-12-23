import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { interval, Subscription } from 'rxjs';

import {
  DeviceService, DeviceStatus, FirmwareRelease, FirmwareUpdateAttempt, FirmwareUpdateStatus
} from '../../services/device.service';

const OTA_PROTOCOL = 2;

@Component({
  selector: 'app-firmware-management',
  templateUrl: './firmware-management.component.html',
  styleUrls: ['./firmware-management.component.css']
})
export class FirmwareManagementComponent implements OnInit, OnDestroy {
  showUpload = false;
  showReleases = true;
  showHistory = false;

  deviceStatus?: DeviceStatus | null;
  releases?: FirmwareRelease[];
  updates?: FirmwareUpdateAttempt[];
  activeAttemptId?: number;
  releaseError = '';
  historyError = '';
  updateError = '';
  sendingUpdate = false;

  version = '';
  releaseNotes = '';
  firmwareFile?: File;
  uploadError = '';
  uploadMessage = '';
  uploading = false;

  readonly statusLabels: Record<FirmwareUpdateStatus, string> = {
    in_progress: 'In progress',
    success: 'Success',
    failed: 'Failed',
    unknown: 'Unknown'
  };

  private readonly subscriptions = new Subscription();
  private statusRequest?: Subscription;
  private releasesRequest?: Subscription;
  private historyRequest?: Subscription;

  constructor(private deviceService: DeviceService) {}

  ngOnInit(): void {
    this.refresh();
    this.subscriptions.add(interval(5000).subscribe(() => {
      this.loadStatus();
      if (this.activeAttemptId !== undefined || !this.updates || this.historyError) {
        this.loadHistory();
      }
    }));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  toggleUpload(): void { this.showUpload = !this.showUpload; }
  toggleReleases(): void { this.showReleases = !this.showReleases; }
  toggleHistory(): void { this.showHistory = !this.showHistory; }

  get runningVersion(): string | undefined {
    return this.deviceStatus?.online ? this.deviceStatus.firmwareVersion : undefined;
  }

  get otaReady(): boolean {
    return !!this.runningVersion && this.supportsOta && this.deviceStatus?.otaReady === true;
  }

  get supportsOta(): boolean {
    return this.deviceStatus?.otaProtocol === OTA_PROTOCOL;
  }

  get activeAttempt(): FirmwareUpdateAttempt | undefined {
    return this.updates?.find(update => update.id === this.activeAttemptId);
  }

  get lastCompletedAttempt(): FirmwareUpdateAttempt | undefined {
    return this.updates?.find(update => update.status !== 'in_progress');
  }

  get loadingReleases(): boolean {
    return this.releasesRequest?.closed === false;
  }

  get loadingHistory(): boolean {
    return this.historyRequest?.closed === false;
  }

  refresh(): void {
    this.loadStatus();
    this.loadReleases();
    this.loadHistory();
  }

  selectFile(input: HTMLInputElement): void {
    this.firmwareFile = input.files?.[0];
    this.uploadError = '';
    this.uploadMessage = '';
  }

  clearFile(input: HTMLInputElement): void {
    this.firmwareFile = undefined;
    input.value = '';
  }

  uploadFirmware(input: HTMLInputElement): void {
    if (this.uploading || this.loadingReleases) return;

    this.uploadError = '';
    this.uploadMessage = '';
    const version = this.version.trim();
    const file = this.firmwareFile;
    if (!version) {
      this.uploadError = 'Enter a firmware version.';
      return;
    }
    if (!file || file.size === 0 || !file.name.toLowerCase().endsWith('.bin')) {
      this.uploadError = 'Select a non-empty firmware .bin file.';
      return;
    }

    this.uploading = true;
    this.subscriptions.add(this.deviceService.uploadFirmware(version, file, this.releaseNotes.trim()).subscribe({
      next: release => {
        this.uploading = false;
        this.uploadMessage = `Firmware ${release.version} uploaded.`;
        this.version = '';
        this.releaseNotes = '';
        this.clearFile(input);
        this.loadReleases();
      },
      error: (error: HttpErrorResponse) => {
        this.uploading = false;
        this.uploadError = error.error?.error ?? 'Could not upload firmware.';
      }
    }));
  }

  canInstall(release: FirmwareRelease): boolean {
    return this.otaReady && release.target_chip === 'ESP32-C6' && release.version !== this.runningVersion &&
      this.activeAttemptId === undefined && !!this.updates && !this.historyError &&
      !this.loadingHistory && !this.sendingUpdate;
  }

  install(release: FirmwareRelease): void {
    if (!this.canInstall(release) ||
        !window.confirm(`Install firmware ${release.version} on the device running ${this.runningVersion}?`)) {
      return;
    }

    this.updateError = '';
    this.sendingUpdate = true;
    this.subscriptions.add(this.deviceService.startFirmwareUpdate(release.id).subscribe({
      next: response => {
        this.activeAttemptId = response.attemptId;
        this.sendingUpdate = false;
        this.loadHistory();
      },
      error: (error: HttpErrorResponse) => {
        const response = error.error;
        this.updateError = response?.error ?? 'Could not confirm the update request. Check the update history.';
        if (typeof response?.attemptId === 'number' &&
            (response.status === 'in_progress' || error.status === 409)) {
          this.activeAttemptId = response.attemptId;
        }
        this.sendingUpdate = false;
        this.loadHistory();
      }
    }));
  }

  private loadStatus(): void {
    if (this.statusRequest?.closed === false) return;

    this.statusRequest = this.deviceService.getStatus().subscribe({
      next: status => { this.deviceStatus = status; },
      error: () => { this.deviceStatus = null; }
    });
    this.subscriptions.add(this.statusRequest);
  }

  private loadReleases(): void {
    if (this.loadingReleases || this.uploading) return;

    this.releasesRequest = this.deviceService.getFirmwareReleases().subscribe({
      next: releases => {
        this.releases = releases;
        this.releaseError = '';
      },
      error: (error: HttpErrorResponse) => {
        this.releaseError = error.error?.error ?? 'Could not load firmware releases.';
      }
    });
    this.subscriptions.add(this.releasesRequest);
  }

  private loadHistory(): void {
    if (this.loadingHistory || this.sendingUpdate) return;

    this.historyRequest = this.deviceService.getFirmwareUpdates().subscribe({
      next: updates => {
        const completed = updates.find(update =>
          update.id === this.activeAttemptId && update.status !== 'in_progress');
        this.updates = updates;
        this.historyError = '';
        this.activeAttemptId = updates.find(update => update.status === 'in_progress')?.id;
        if (completed) {
          this.updateError = '';
          this.deviceStatus = undefined;
          this.statusRequest?.unsubscribe();
          this.loadStatus();
        }
      },
      error: (error: HttpErrorResponse) => {
        this.historyError = error.error?.error ?? 'Could not load update history.';
      }
    });
    this.subscriptions.add(this.historyRequest);
  }
}
