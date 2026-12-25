// The error an offline reader throws for an unknown schema or version.

export class UnsupportedOfflineArtifactError extends TypeError {
  readonly code = 'unsupported_artifact';

  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedOfflineArtifactError';
  }
}
