import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface RGBColor {
  r: number;
  g: number;
  b: number;
}

export interface SensorData {
  temperature: number;
  humidity: number;
  pressure: number;
}

export interface DeviceOtaStatus {
  attemptId: number;
  targetVersion: string;
  outcome: 'pending' | 'success' | 'failed';
}

export interface DeviceStatus {
  device: string;
  online: boolean;
  ip: string;
  uptime?: number;
  wifiSignal?: number;
  firmwareVersion?: string;
  otaProtocol?: number;
  otaReady?: boolean;
  ota?: DeviceOtaStatus | null;
  color?: RGBColor;
  sensor?: SensorData;
}

export interface FirmwareRelease {
  id: number;
  version: string;
  size_bytes: number;
  description: string | null;
  target_chip: string;
  created_at: string;
}

export type FirmwareUpdateStatus = 'in_progress' | 'success' | 'failed' | 'unknown';

export interface FirmwareUpdateAttempt {
  id: number;
  previous_version: string | null;
  target_version: string;
  status: FirmwareUpdateStatus;
  started_at: string | null;
  completed_at: string | null;
  error_message: string | null;
}

export interface OtaUpdateResponse {
  attemptId: number;
  firmwareVersionId: number;
  status: 'in_progress';
}

export interface SensorReading {
  id: number;
  timestamp: string;
  temperature: number;
  humidity: number;
  pressure: number;
}

@Injectable({
  providedIn: 'root'
})
export class DeviceService {

  private apiUrl = 'http://localhost:3000/api';

  constructor(private http: HttpClient) {}

  setColor(color: RGBColor): Observable<any> {
    return this.http.post(
      `${this.apiUrl}/color`,
      color
    );
  }

  getStatus(): Observable<DeviceStatus> {
    return this.http.get<DeviceStatus>(
      `${this.apiUrl}/status`
    );
  }

  getHistory(): Observable<SensorReading[]> {
    return this.http.get<SensorReading[]>(
      `${this.apiUrl}/history`
    );
  }

  getFirmwareReleases(): Observable<FirmwareRelease[]> {
    return this.http.get<FirmwareRelease[]>(`${this.apiUrl}/firmware/releases`);
  }

  uploadFirmware(version: string, firmware: File, releaseNotes: string): Observable<FirmwareRelease> {
    const form = new FormData();
    form.append('firmware', firmware);
    form.append('version', version);
    if (releaseNotes) {
      form.append('releaseNotes', releaseNotes);
    }
    return this.http.post<FirmwareRelease>(`${this.apiUrl}/firmware/releases`, form);
  }

  startFirmwareUpdate(firmwareVersionId: number): Observable<OtaUpdateResponse> {
    return this.http.post<OtaUpdateResponse>(`${this.apiUrl}/update`, { firmwareVersionId });
  }

  getFirmwareUpdates(): Observable<FirmwareUpdateAttempt[]> {
    return this.http.get<FirmwareUpdateAttempt[]>(`${this.apiUrl}/firmware/updates`);
  }
}
