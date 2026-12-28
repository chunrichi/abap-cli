/** Documentation page attached to one ATC finding by `check atc --docs`. */
export interface CheckIssueDocumentation {
  /** ADT documentation URI from the finding's worklist link. */
  uri: string;
  /** The documentation HTML converted to readable plain text. */
  text: string;
}

/** One finding, unified across syntax / content / ATC modes. */
export interface CheckIssue {
  file: string;
  line: number;
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  /** Present only for ATC findings with `--docs` when a doc page was loaded. */
  documentation?: CheckIssueDocumentation;
}
