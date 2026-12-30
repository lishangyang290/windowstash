export type Component = 'extension' | 'companion' | 'native-host' | 'companion-rust';
export interface TraceContext { operationId: string; parentEventId?: string; trigger?: string; workspace?: string }
export interface DiagnosticEvent {
  id: string; timestamp: string; level: 'INFO' | 'WARN' | 'ERROR'; component: Component;
  event: string; operationId: string; parentEventId?: string; correlationId?: string; blockedByOperationId?: string;
  workspaceRef?: string; cloudVersion?: string; targetRef?: string; durationMs?: number;
  result: 'started' | 'success' | 'waiting' | 'failed' | 'cancelled' | 'observed';
  devicePlatform: string; deviceId: string; deviceSource?: 'native' | 'profile' | 'app' | 'unknown'; processId: string; buildId: string;
  source: string; trigger?: string; errorCode?: string; retryAttempt?: number;
  state: Record<string, number | boolean | string>;
}

export type Disposition = 'actionable' | 'historical' | 'recovered' | 'routine';
export type Outcome = 'succeeded' | 'recovered' | 'waiting' | 'failed' | 'unknown' | 'cancelled';
export interface Finding {
  operationKey?: string; kind?: string; outcome?: Outcome; disposition?: Disposition;
  severity?: 'info' | 'warning' | 'error'; recoveryEvidence?: string[];
  confidence: 'confirmed' | 'suspected' | 'insufficient'; symptom: string;
  evidence: string[]; lastSuccess?: string; firstAbnormal?: string;
  devices: string[]; components: string[]; source: string[];
  hypothesis: string; check: string; missing: string[];
}
