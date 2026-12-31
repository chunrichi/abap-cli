/** One finding, unified across syntax / content / ATC modes. */
export interface CheckIssue {
  file: string;
  line: number;
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  /** ATC findings only: ADT documentation URI from the worklist link. */
  documentationUri?: string;
  /** ATC findings only: SAP source location URI of the finding. */
  sapUri?: string;
}
