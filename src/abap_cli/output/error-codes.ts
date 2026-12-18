/**
 * Error code constants — single source of truth.
 * Categorisation drives the exit-code mapper; the literal `code` value
 * stays backward-compatible with existing call sites.
 */

export type ErrorCategory =
  | 'UNKNOWN'          // exit 1 — generic fallback for unmapped exceptions
  | 'USAGE'            // exit 2 — bad flag combination, missing positional
  | 'CONFIG_ERROR'     // exit 3 — missing/invalid config or profile
  | 'TLS_ERROR'        // exit 4 — TLS handshake failure
  | 'AUTH_ERROR'       // exit 5 — HTTP 401/403 from SAP
  | 'SAP_ERROR'        // exit 6 — server error / ICF status='error'
  | 'VALIDATION_ERROR' // exit 7 — semantic rejection (see below)
  | 'NOT_FOUND'        // exit 8 — OBJECT_NOT_FOUND, AMBIGUOUS_OBJECT
  | 'LOCKED'           // exit 9 — LOCK_FAILED
  // reserved-range categories with explicit exit codes.
  // Split from VALIDATION_ERROR so the agent/exit-channel tells the user
  // *which* validation failure happened (capability gap vs. semantic rejection).
  | 'DDLS_NOT_SUPPORTED' // exit 64 - DDLS requested on ECC release that lacks DDL sources
  | 'CHANNEL_DETECT';   // exit 65 - channel-detect could not classify the system profile
/**
 * Sub-codes are emitted as the `code` value to preserve backward compatibility
 * with existing callers. `UNLOCK_WARNING` is a WarningCode (meta.warnings),
 * not an error — see output/meta.ts and push-flow.ts's onWarning callback.
 */
export type ErrorCode =
  // Top-level categories
  | 'UNKNOWN'             // NEW — unmapped exception fallback (exit 1)
  | 'CONFIG_ERROR'
  | 'SAP_ERROR'
  | 'TLS_ERROR'           // NEW
  | 'AUTH_ERROR'          // NEW
  // Legacy categories
  | 'USAGE'
  | 'INVALID_ARGUMENT'
  | 'FILE_PARSE_ERROR'
  // Not-found family
  | 'OBJECT_NOT_FOUND'
  | 'AMBIGUOUS_OBJECT'
  | 'NOT_FOUND'
  // Locked family
  | 'LOCK_FAILED'
  | 'LOCKED'
  // Semantic-rejection family
  | 'ACTIVATION_FAILED'
  | 'SYNTAX_ERROR'
  | 'NO_TRANSPORT'
  | 'TRANSPORT_CREATE_FAILED'
  | 'TRANSPORT_NOT_FOUND'  // NEW
  | 'CREATE_FAILED'
  | 'DDIC_NOT_SUPPORTED'
  | 'DDIC_CREATE_FAILED'    // ICF /ddic/<type> POST failure (SAP_ERROR)
  | 'DDIC_OBJECT_NOT_FOUND' // ICF /ddic/<type>/<name> GET 404 (NOT_FOUND)
  | 'DDIC_TABL_FORMAT_UNSUPPORTED' // canonical TABL projection cannot represent the object (VALIDATION_ERROR)
  | 'DTEL_CATEGORY_UNSUPPORTED'    // DTEL dataTypeInformation.category not in {domain, predefinedType, typeRef} (VALIDATION_ERROR)
  | 'TABL_FOREIGN_KEY_UNSUPPORTED' // TABL/STRU declares a foreign key the ICF write path cannot persist (VALIDATION_ERROR)
  | 'TTYP_ROW_STRUCTURE_UNSUPPORTED' // TTYP inline rowStructure has no DDIC table-type representation (VALIDATION_ERROR)
  | 'TABT_VALIDATION_FAILED'       // .tabl.settings.json failed tabt-v1.json enum validation (VALIDATION_ERROR)
  | 'TYPE_NOT_SUPPORTED'
  | 'OVERWRITE_REQUIRED'   // NEW
  | 'MISSING_TRANSPORT'    // NEW — delete requires --tr outside local packages
  | 'DELETE_FAILED'        // NEW — abap delete general failure (lock/delete/unlock cycle)
  | 'PUSH_FAILED'
  | 'READONLY_METADATA'     // a source object's AFF `.json` metadata was handed to push (VALIDATION_ERROR)
  | 'TEST_FAILED'           // ABAP Unit run reported failing tests (VALIDATION_ERROR)
  | 'GATE_FAILED'           // project gate verdict FAIL — receipt written, blocking findings present (VALIDATION_ERROR)
  | 'TIER_BLOCKED'          // command blocked by the active profile's safety tier (qa/prod read-only gate) (VALIDATION_ERROR)
  | 'PULL_PARTIAL_FAILURE'  // some objects in a pull succeeded, others failed (VALIDATION_ERROR)
  | 'VALIDATION_ERROR'     // semantic rejection (exit 7)
  | 'OBJECT_EXISTS'        // normalized legacy code (USAGE/2), used by create.ts
  | 'FILE_EXISTS'          // normalized legacy code (USAGE/2), used by init.ts
  | 'COMMAND_MOVED'        // normalized legacy code (VALIDATION_ERROR/7); command retired (e.g. atc → check atc)
  // classrun runner error codes
  | 'METHOD_FAILED'           // target method raised cx_root (VALIDATION_ERROR)
  | 'METHOD_NOT_SUPPORTED'    // method signature not adapter-compatible (VALIDATION_ERROR)
  | 'CLASS_NOT_RUNNABLE'      // target class lacks if_oo_adt_classrun~main (VALIDATION_ERROR)
  | 'LOCAL_CLASS_NOT_RUNNABLE'// class name contains `~` (local class) (SAP_ERROR)
  | 'OBJECT_NOT_ACTIVE'       // target class is inactive (SAP_ERROR)
  | 'WRAPPER_NOT_DEPLOYED'    // ZCL_ABAP_VIBE_RUNNER missing on target system (NOT_FOUND)
  | 'ICF_IDENTITY_UNAVAILABLE' // ICF /whoami route missing — bundled service not deployed / outdated (NOT_FOUND)
  | 'TIMEOUT'                 // classrun exceeded --timeout (SAP_ERROR)
  | 'WRAPPER_INPUT_UNAVAILABLE' // SAP classrun endpoint does not inject method args (SAP_ERROR)
  // read-only table data query error codes
  | 'TABLE_NOT_FOUND'          // ICF /data/query — table/view does not exist (NOT_FOUND)
  | 'SENSITIVE_TABLE'          // select refused: table carries credentials / personal / bank data (VALIDATION_ERROR)
  // F-16 report runner (ICF /run/report)
  | 'REPORT_NOT_FOUND'         // target program is not in TRDIR (NOT_FOUND)
  | 'REPORT_NOT_EXECUTABLE'    // target exists but is not an executable report (VALIDATION_ERROR)
  | 'REPORT_RUN_FAILED'        // SUBMIT failed or list conversion failed (SAP_ERROR)
  | 'REPORT_NO_LIST_OUTPUT'    // report produced no capturable list (SAP_ERROR)
  | 'TABLE_TYPE_NOT_SUPPORTED' // ICF /data/query — pool/cluster/structure not queryable (VALIDATION_ERROR)
  | 'INVALID_FIELD'            // ICF /data/query — field not in table / explicit large-object projection (VALIDATION_ERROR)
  | 'INVALID_WHERE'            // ICF /data/query — where syntax/op/field/type/MANDT violation (VALIDATION_ERROR)
  | 'LIMIT_EXCEEDED'           // ICF /data/query — limit > 10000 or non-integer (VALIDATION_ERROR)
  | 'OFFSET_EXCEEDED'          // ICF /data/query — offset > 100000 or non-integer (VALIDATION_ERROR)
  | 'QUERY_FAILED'             // ICF /data/query — runtime dynamic SQL error (SAP_ERROR)
    // HTTP service (SICF node) error codes
    | 'HTTP_CREATE_FAILED'       // ICF /http/<name> POST failure (SAP_ERROR)
    | 'HTTP_OBJECT_NOT_FOUND'    // ICF /http/<name> GET/DELETE 404 (NOT_FOUND)
    | 'HTTP_SERVICE_INVALID'     // malformed /http path or SICF name (VALIDATION_ERROR)
    | 'HTTP_PACKAGE_NOT_SUPPORTED' // create/push refused: transportable SICF package (VALIDATION_ERROR)
    | 'HTTP_SERVICE_HAS_CHILDREN' // delete refused: node still has child nodes (VALIDATION_ERROR)
    | 'HTTP_SERVICE_ROOT_NODE'   // delete refused: SICF root node (VALIDATION_ERROR)
    | 'HTTP_SERVICE_NOT_AUTHORIZED' // delete refused: SICF authority check (AUTH_ERROR)
    | 'HTTP_DELETE_UNSUPPORTED'  // delete refused: transported / unmanaged node (VALIDATION_ERROR)
    | 'HTTP_DELETE_FAILED'       // ICF /http/<name> DELETE failure (SAP_ERROR)
  // abap-file-format three-piece TABL/STRU pull diagnostics
  | 'TABL_DDL_INVALID'          // DDL parse failure (VALIDATION_ERROR/exit 7)
  | 'TABL_ARTIFACT_INCOMPLETE'  // wire missing mainJson or ddicSource (VALIDATION_ERROR/exit 7)
  | 'TABL_DDL_PARSE_FAILED'     // SAP 500 + abap.string(N) DDL parser bug (NOT_FOUND/exit 8)
  // tcode: ICF /tcode/<code> transaction lookup
  | 'TCODE_NOT_FOUND'           // TSTC entry does not exist (NOT_FOUND/exit 8)
  | 'TCODE_NOT_AUTHORIZED'      // S_TCODE authority check failed (AUTH_ERROR/exit 5)
  // TRAN (SE93 transaction code) ICF /tran route
  | 'TRAN_OBJECT_NOT_FOUND'      // TSTC/TADIR entry does not exist (NOT_FOUND/exit 8)
  | 'TRAN_INVALID_PAYLOAD'       // malformed wire JSON body (VALIDATION_ERROR)
  | 'TRAN_NAME_MISMATCH'         // payload name differs from the URL transaction (VALIDATION_ERROR)
  | 'TRAN_SERVICE_INVALID'       // path/name malformed (VALIDATION_ERROR)
  | 'TRAN_TYPE_INVALID'          // unknown transactionType / illegal_type from the insert FM (VALIDATION_ERROR)
  | 'TRAN_DESCRIPTION_REQUIRED'  // header.description missing (VALIDATION_ERROR)
  | 'TRAN_DESCRIPTION_TOO_LONG'  // header.description above the AFF limit (VALIDATION_ERROR)
  | 'TRAN_PROGRAM_REQUIRED'      // dialog/report transaction without a program (VALIDATION_ERROR)
  | 'TRAN_DYNNR_INVALID'         // dynpro value is not 1-4 digits (VALIDATION_ERROR)
  | 'TRAN_PARENT_REQUIRED'       // parameter/variant transaction without a core transaction (VALIDATION_ERROR)
  | 'TRAN_VARIANT_REQUIRED'      // variant transaction without a variant name (VALIDATION_ERROR)
  | 'TRAN_TRANSPORT_REQUIRED'    // transportable package write/delete without a request (VALIDATION_ERROR)
  | 'TRAN_OO_NOT_SUPPORTED'      // OO transactions cannot be written through RPY_TRANSACTION_INSERT (VALIDATION_ERROR)
  | 'TRAN_DELETE_UNSUPPORTED'    // transported transactions must be deleted in SE93 (VALIDATION_ERROR)
  | 'TRAN_NOT_AUTHORIZED'        // RS_CORR_INSERT permission_failure (AUTH_ERROR/exit 5)
  | 'TRAN_WRITE_CANCELLED'       // insert FM cancelled by a SAP dialog (SAP_ERROR)
  | 'TRAN_PACKAGE_INVALID'       // RS_CORR_INSERT unknown object class/package (VALIDATION_ERROR)
  | 'TRAN_PACKAGE_ASSIGN_FAILED' // RS_CORR_INSERT failed (SAP_ERROR)
  | 'TRAN_NAME_NOT_ALLOWED'      // insert FM name_not_allowed (VALIDATION_ERROR)
  | 'TRAN_NAME_CONFLICT'         // insert FM name_conflict (VALIDATION_ERROR)
  | 'TRAN_OBJECT_INCONSISTENT'   // insert FM object_inconsistent (SAP_ERROR)
  | 'TRAN_DB_ACCESS_ERROR'       // insert FM db_access_error (SAP_ERROR)
  | 'TRAN_WRITE_FAILED'          // insert FM failed / row not persisted (SAP_ERROR)
  | 'TRAN_TSTCC_WRITE_FAILED'    // TSTCC user-interface attributes not persisted (SAP_ERROR)
  | 'TRAN_AUTH_WRITE_FAILED'     // TSTCA start authorization not persisted (SAP_ERROR)
  | 'TRAN_TADIR_DELETE_FAILED'   // TADIR entry not removed on delete (SAP_ERROR)
  // VIEW (database view) ICF route — local-extension view-v1 document
  | 'VIEW_INVALID_PAYLOAD'      // malformed JSON body / not a view-v1 document (VALIDATION_ERROR)
  | 'VIEW_NAME_INVALID'         // name empty, >16 chars, whitespace, or payload/URL mismatch (VALIDATION_ERROR)
  | 'VIEW_TYPE_INVALID'         // unknown viewClass (VALIDATION_ERROR)
  | 'VIEW_REQUIRED_FIELD'       // missing header.description / tables / fields / join fields (VALIDATION_ERROR)
  | 'VIEW_TABLE_NOT_FOUND'      // tables[] references a table that does not exist (NOT_FOUND)
  | 'VIEW_FIELD_INVALID'        // field does not exist in its table or is not declared (VALIDATION_ERROR)
  | 'VIEW_INCONSISTENT'         // DDIF_VIEW_PUT view_inconsistent (VALIDATION_ERROR)
  | 'VIEW_WRITE_REFUSED'        // DDIF_VIEW_PUT put_refused — illegal projection/name conflict (VALIDATION_ERROR)
  | 'VIEW_WRITE_FAILED'         // DDIF_VIEW_PUT failure / package assignment failure (SAP_ERROR)
  | 'VIEW_ACTIVATION_FAILED'    // DDIF_VIEW_ACTIVATE failed (SAP_ERROR)
  | 'VIEW_NOT_AUTHORIZED'       // RS_CORR_INSERT permission_failure / delete permission (AUTH_ERROR)
  | 'VIEW_TRANSPORT_REQUIRED'   // non-$TMP write without a valid transport request (VALIDATION_ERROR)
  | 'VIEW_PACKAGE_ASSIGN_FAILED'// RS_CORR_INSERT failed for another reason (SAP_ERROR)
  | 'VIEW_DELETE_UNSUPPORTED'   // delete of a transported view via ICF (VALIDATION_ERROR)
  | 'VIEW_DELETE_FAILED'        // RS_DD_DELETE_OBJ failure (SAP_ERROR)
  // SHLP (search help) ICF route — local-extension shlp-v1 document
  | 'SHLP_INVALID_PAYLOAD'      // malformed JSON body / not a shlp-v1 document (VALIDATION_ERROR)
  | 'SHLP_NAME_INVALID'         // name empty, >30 chars, whitespace, or payload/URL mismatch (VALIDATION_ERROR)
  | 'SHLP_KIND_INVALID'         // kind is neither elementary nor collective (VALIDATION_ERROR)
  | 'SHLP_REQUIRED_FIELD'       // missing header.description / parameters / includedSearchHelps / mappings (VALIDATION_ERROR)
  | 'SHLP_SELECTION_METHOD_NOT_FOUND' // elementary selectionMethod does not exist in DD02L (NOT_FOUND)
  | 'SHLP_FIELD_INVALID'        // parameter/mapping field invalid or not derivable (VALIDATION_ERROR)
  | 'SHLP_INCLUDED_NOT_FOUND'   // included search help does not exist (NOT_FOUND)
  | 'SHLP_INCONSISTENT'         // DDIF_SHLP_PUT shlp_inconsistent (VALIDATION_ERROR)
  | 'SHLP_WRITE_REFUSED'        // DDIF_SHLP_PUT put_refused (VALIDATION_ERROR)
  | 'SHLP_WRITE_FAILED'         // DDIF_SHLP_PUT failure / package assignment failure (SAP_ERROR)
  | 'SHLP_ACTIVATION_FAILED'    // DDIF_SHLP_ACTIVATE failed (SAP_ERROR)
  | 'SHLP_NOT_AUTHORIZED'       // RS_CORR_INSERT permission_failure / delete permission (AUTH_ERROR)
  | 'SHLP_TRANSPORT_REQUIRED'   // non-$TMP write without a valid transport request (VALIDATION_ERROR)
  | 'SHLP_PACKAGE_ASSIGN_FAILED'// RS_CORR_INSERT failed for another reason (SAP_ERROR)
  | 'SHLP_DELETE_UNSUPPORTED'   // delete of a transported search help via ICF (VALIDATION_ERROR)
  | 'SHLP_DELETE_FAILED'        // RS_DD_DELETE_OBJ failure (SAP_ERROR)
  // Authorization-object family (AUTH / SUSC / SUCU / SUSH / SUSO) — the
  // hand-written ICF routes under /auth/<sub>/<name> share one code shape.
  // AUTH
  | 'AUTH_INVALID_PAYLOAD'
  | 'AUTH_NAME_INVALID'
  | 'AUTH_NOT_FOUND'
  | 'AUTH_ALREADY_EXISTS'
  | 'AUTH_TRANSPORT_REQUIRED'
  | 'AUTH_TRANSPORT_INVALID'
  | 'AUTH_PACKAGE_ERROR'
  | 'AUTH_NOT_AUTHORIZED'
  | 'AUTH_WRITE_FAILED'
  | 'AUTH_READ_FAILED'
  | 'AUTH_LOCKED'
  | 'AUTH_DELETE_REFUSED'
  | 'AUTH_DELETE_UNSUPPORTED' // non-local delete cannot record a CTS removal in the ICF context
  | 'AUTH_DELETE_FAILED'
  | 'AUTH_UNSUPPORTED'
  | 'AUTH_NOT_IMPLEMENTED'
  // SUSC
  | 'SUSC_INVALID_PAYLOAD'
  | 'SUSC_NAME_INVALID'
  | 'SUSC_NOT_FOUND'
  | 'SUSC_ALREADY_EXISTS'
  | 'SUSC_TRANSPORT_REQUIRED'
  | 'SUSC_TRANSPORT_INVALID'
  | 'SUSC_PACKAGE_ERROR'
  | 'SUSC_NOT_AUTHORIZED'
  | 'SUSC_WRITE_FAILED'
  | 'SUSC_READ_FAILED'
  | 'SUSC_LOCKED'
  | 'SUSC_DELETE_REFUSED'
  | 'SUSC_DELETE_UNSUPPORTED' // non-local delete cannot record a CTS removal in the ICF context
  | 'SUSC_DELETE_FAILED'
  | 'SUSC_UNSUPPORTED'
  | 'SUSC_NOT_IMPLEMENTED'
  // SUCU
  | 'SUCU_INVALID_PAYLOAD'
  | 'SUCU_NAME_INVALID'
  | 'SUCU_NOT_FOUND'
  | 'SUCU_ALREADY_EXISTS'
  | 'SUCU_TRANSPORT_REQUIRED'
  | 'SUCU_TRANSPORT_INVALID'
  | 'SUCU_PACKAGE_ERROR'
  | 'SUCU_NOT_AUTHORIZED'
  | 'SUCU_WRITE_FAILED'
  | 'SUCU_READ_FAILED'
  | 'SUCU_LOCKED'
  | 'SUCU_DELETE_REFUSED'
  | 'SUCU_DELETE_UNSUPPORTED' // non-local delete cannot record a CTS removal in the ICF context
  | 'SUCU_DELETE_FAILED'
  | 'SUCU_UNSUPPORTED'
  | 'SUCU_NOT_IMPLEMENTED'
  // SUSH
  | 'SUSH_INVALID_PAYLOAD'
  | 'SUSH_NAME_INVALID'
  | 'SUSH_NOT_FOUND'
  | 'SUSH_ALREADY_EXISTS'
  | 'SUSH_TRANSPORT_REQUIRED'
  | 'SUSH_TRANSPORT_INVALID'
  | 'SUSH_PACKAGE_ERROR'
  | 'SUSH_NOT_AUTHORIZED'
  | 'SUSH_WRITE_FAILED'
  | 'SUSH_READ_FAILED'
  | 'SUSH_LOCKED'
  | 'SUSH_DELETE_REFUSED'
  | 'SUSH_DELETE_UNSUPPORTED' // non-local delete cannot record a CTS removal in the ICF context
  | 'SUSH_DELETE_FAILED'
  | 'SUSH_UNSUPPORTED'
  | 'SUSH_NOT_IMPLEMENTED'
  // SUSO
  | 'SUSO_INVALID_PAYLOAD'
  | 'SUSO_NAME_INVALID'
  | 'SUSO_NOT_FOUND'
  | 'SUSO_ALREADY_EXISTS'
  | 'SUSO_TRANSPORT_REQUIRED'
  | 'SUSO_TRANSPORT_INVALID'
  | 'SUSO_PACKAGE_ERROR'
  | 'SUSO_NOT_AUTHORIZED'
  | 'SUSO_WRITE_FAILED'
  | 'SUSO_READ_FAILED'
  | 'SUSO_LOCKED'
  | 'SUSO_DELETE_REFUSED'
  | 'SUSO_DELETE_UNSUPPORTED' // non-local delete cannot record a CTS removal in the ICF context
  | 'SUSO_DELETE_FAILED'
  | 'SUSO_UNSUPPORTED'
  | 'SUSO_NOT_IMPLEMENTED'
  // AFF validator/CLI errors
  | 'AFF_SCHEMA_MISSING'        // canonical schema file not found for a type (VALIDATION_ERROR/exit 7)
  | 'AFF_SCHEMA_INVALID'        // canonical schema file present but unparseable (VALIDATION_ERROR/exit 7)
  | 'AFF_SCHEMA_COMPILE_ERROR'  // ajv compile raised (VALIDATION_ERROR/exit 7)
  | 'AFF_FIXTURE_INVALID'       // a fixture failed schema validation (VALIDATION_ERROR/exit 7)
  // generic AFF-over-ICF channel (/aff/<TYPE>/<NAME>) — codes mirror the endpoint
  | 'AFF_NOT_FOUND'             // object does not exist in TADIR/serializer (NOT_FOUND/exit 8)
  | 'AFF_SERVICE_INVALID'       // /aff path malformed — type/name missing (VALIDATION_ERROR/exit 7)
  | 'AFF_UNSUPPORTED'           // release has no AFF handler for the type (SAP_ERROR/exit 6)
  | 'AFF_WRITE_UNSUPPORTED'     // endpoint deployed without the create/update path yet (SAP_ERROR/exit 6)
  | 'AFF_DELETE_UNSUPPORTED'    // endpoint deployed without the delete path yet (SAP_ERROR/exit 6)
  | 'AFF_TYPE_INVALID'          // type code is not a valid TADIR object type (VALIDATION_ERROR/exit 7)
  | 'AFF_NAME_INVALID'          // object name missing/too long/illegal (VALIDATION_ERROR/exit 7)
  | 'AFF_READ_FAILED'           // AFF serialization failed server-side (SAP_ERROR/exit 6)
  | 'AFF_ALREADY_EXISTS'        // POST on an existing object (VALIDATION_ERROR/exit 7)
  | 'AFF_PACKAGE_REQUIRED'      // POST without a target package (VALIDATION_ERROR/exit 7)
  | 'AFF_FILE_INVALID'          // bundle file set/names/JSON malformed (VALIDATION_ERROR/exit 7)
  | 'AFF_TRANSPORT_REQUIRED'    // non-local write/delete without a request (VALIDATION_ERROR/exit 7)
  | 'AFF_LOCKED'                // object locked by another user (LOCKED/exit 9)
  | 'AFF_WRITE_FAILED'          // AFF deserialization failed server-side (SAP_ERROR/exit 6)
  | 'AFF_ACTIVATION_FAILED'     // deserialized object could not be activated (VALIDATION_ERROR/exit 7)
  | 'AFF_DELETE_FAILED'         // AFF delete failed server-side (SAP_ERROR/exit 6)
  | 'DOCU_PUSH_FAILED'          // ICF POST /ddic/<type>/<name>/docu failure (SAP_ERROR/exit 6)
  | 'SESSION_JAR_DECRYPT_FAILED' // AES-GCM tag mismatch / corrupt blob / wrong system hash (VALIDATION_ERROR)
  | 'SESSION_INVALID'            // SAP 401/403/440 after cookie inject — caller should re-login (VALIDATION_ERROR)
  | 'SESSION_REUSE_UNSUPPORTED'  // cloud/BTP system: cookie reuse not applicable (VALIDATION_ERROR)
  // channel detection failure / DDLS not supported on ECC
  | 'CHANNEL_DETECTION_FAILED'   // system profile could not be parsed (CONFIG_ERROR/exit 3)
  | 'DDLS_NOT_SUPPORTED_ON_ECC'  // DDLS has no ICF fallback; ECC releases before DDL sources cannot serve CDS
  // ENQU (lock object) / NROB (number range object) ICF routes
  | 'ENQU_CREATE_FAILED'         // ICF /ddic/enqu POST failure (SAP_ERROR)
  | 'ENQU_PUSH_FAILED'           // ICF /ddic/enqu POST failure during push (SAP_ERROR)
  | 'ENQU_PACKAGE_NOT_SUPPORTED' // ENQU create outside a local ($-prefixed) package (VALIDATION_ERROR)
  | 'ENQU_NAME_INVALID'          // ENQU name missing / too long (VALIDATION_ERROR)
  | 'ENQU_DELETE_UNSUPPORTED'    // delete of a transported lock object via ICF (VALIDATION_ERROR)
  | 'ENQU_DELETE_FAILED'         // RS_DD_DELETE_OBJ failure (SAP_ERROR)
  | 'ENQU_NOT_AUTHORIZED'        // RS_DD_DELETE_OBJ permission failure (AUTH_ERROR)
  | 'NROB_CREATE_FAILED'         // ICF /ddic/nrob POST failure (SAP_ERROR)
  | 'NROB_PUSH_FAILED'           // ICF /ddic/nrob POST failure during push (SAP_ERROR)
  | 'NROB_PACKAGE_NOT_SUPPORTED' // NROB create outside a local ($-prefixed) package (VALIDATION_ERROR)
  | 'NROB_NAME_INVALID'          // NROB name missing / too long (VALIDATION_ERROR)
  | 'NROB_DELETE_UNSUPPORTED'    // delete of a transported number range object via ICF (VALIDATION_ERROR)
  | 'NROB_DELETE_FAILED'         // number-range delete failure (SAP_ERROR)
  | 'ENQU_NOT_IMPLEMENTED'       // ICF handler accepts /ddic/enqu but the SAP-side read/write is not deployed yet (SAP_ERROR)
  | 'NROB_NOT_IMPLEMENTED'       // ICF handler accepts /ddic/nrob but the SAP-side read/write is not deployed yet (SAP_ERROR)
  // bundled-service deploy: dev-class merge into the handler class
  | 'DEPLOY_MANIFEST_INVALID'   // abap/deploy.json missing or inconsistent with abap/src (VALIDATION_ERROR)
  | 'DEPLOY_MERGE_FAILED'       // source split / dependency cycle / rename leftover (VALIDATION_ERROR)
  // XSLT (transformation program) ICF /xslt/<name> route
  | 'XSLT_OBJECT_NOT_FOUND'     // GET/DELETE unknown transformation (NOT_FOUND)
  | 'XSLT_CREATE_FAILED'        // create_new_from_string failed (SAP_ERROR)
  | 'XSLT_PUSH_FAILED'          // ICF POST failure during push (SAP_ERROR)
  | 'XSLT_DELETE_FAILED'        // delete/save cycle failed (SAP_ERROR)
  | 'XSLT_LOAD_FAILED'          // load/attributes failure (SAP_ERROR)
  | 'XSLT_WRITE_CANCELLED'      // save/lock cancelled (SAP_ERROR)
  | 'XSLT_NOT_AUTHORIZED'       // create_new_from_string not_authorized (AUTH_ERROR)
  | 'XSLT_ACTIVATION_FAILED'    // activate reported syntax/generation errors (VALIDATION_ERROR)
  | 'XSLT_INVALID_PAYLOAD'      // malformed wire JSON body (VALIDATION_ERROR)
  | 'XSLT_SERVICE_INVALID'      // missing/invalid transformation name in the URL (VALIDATION_ERROR)
  | 'XSLT_NAME_INVALID'         // transformation name longer than 30 chars / contains blanks (VALIDATION_ERROR)
  | 'XSLT_NAME_MISMATCH'        // payload name differs from the URL transformation (VALIDATION_ERROR)
  | 'XSLT_DESCRIPTION_REQUIRED' // header.description missing (VALIDATION_ERROR)
  | 'XSLT_DESCRIPTION_TOO_LONG' // header.description above the AFF limit (VALIDATION_ERROR)
  | 'XSLT_SOURCE_REQUIRED'      // source (the .xslt.xml content) missing (VALIDATION_ERROR)
  | 'XSLT_SOURCE_LINE_TOO_LONG' // source line above O2PAGELINE-LINE CHAR 255 (VALIDATION_ERROR)
  | 'XSLT_TRANSPORT_REQUIRED'   // transportable package write/delete without a request (VALIDATION_ERROR)
  | 'XSLT_OBJECT_EXISTS'        // create_new_from_string object_already_existing (SAP_ERROR)
  // CDS technical objects (DTDC / DTEB / DSFD / DSFI)
  | 'DSFD_FEATURE_NOT_ENABLED'  // SAP user parameter DD_CDS_DSFD not set; DSFD writes are rejected (VALIDATION_ERROR)
  | 'DRTY_FEATURE_NOT_ENABLED'  // SAP user parameter CDS_SIMPLE_TYPES not set; DRTY writes are rejected (VALIDATION_ERROR)
  // SM59 (HTTP destination) ICF /sm59 route — local-extension sm59-v1 document
  | 'SM59_OBJECT_NOT_FOUND'     // destination does not exist (GET / DELETE) (NOT_FOUND)
  | 'SM59_TYPE_NOT_SUPPORTED'   // destination exists but RFCTYPE is not G (VALIDATION_ERROR)
  | 'SM59_NAME_INVALID'         // destination name empty, >32 chars, or illegal characters (VALIDATION_ERROR)
  | 'SM59_UNSUPPORTED'          // release lacks the SRFC_DESTAPI maintenance classes (VALIDATION_ERROR)
  | 'SM59_INVALID_PAYLOAD'      // malformed JSON body / not an sm59-v1 document (VALIDATION_ERROR)
  | 'SM59_WRITE_FAILED'         // create/update through the SM59 maintenance API failed (SAP_ERROR)
  | 'SM59_READ_FAILED'          // read/delete through the SM59 maintenance API failed (SAP_ERROR)
  // UCON RFC service (SRFC) ICF /srfc route — local-extension srfc-v1 document
  | 'SRFC_OBJECT_NOT_FOUND'      // service does not exist (GET / DELETE) (NOT_FOUND)
  | 'SRFC_NAME_INVALID'          // service name empty, >30 chars, or illegal characters (VALIDATION_ERROR)
  | 'SRFC_INVALID_PAYLOAD'       // malformed JSON body / not an srfc-v1 document (VALIDATION_ERROR)
  | 'SRFC_FUNCTION_NOT_FOUND'    // functionName does not name an existing function module (VALIDATION_ERROR)
  | 'SRFC_FUNCTION_NOT_RFC_ENABLED' // function module exists but is not RFC-enabled (VALIDATION_ERROR)
  | 'SRFC_PROFILE_NOT_FOUND'     // defaultProfile does not exist in UCONPROFHEAD (VALIDATION_ERROR)
  | 'SRFC_PACKAGE_INVALID'       // target package does not exist (VALIDATION_ERROR)
  | 'SRFC_TRANSPORT_REQUIRED'    // transportable package without a transport request (VALIDATION_ERROR)
  | 'SRFC_PACKAGE_ASSIGN_FAILED' // RS_CORR_INSERT failed to record TADIR/CTS (SAP_ERROR)
  | 'SRFC_NOT_AUTHORIZED'        // missing package/transport authorization (AUTH_ERROR)
  | 'SRFC_LOCK_FAILED'           // service locked by another user (LOCKED)
  | 'SRFC_ALREADY_EXISTS'        // create raced with an existing service (VALIDATION_ERROR)
  | 'SRFC_WRITE_FAILED'          // create/update through the persistence classes failed (SAP_ERROR)
  | 'SRFC_READ_FAILED'           // read through the UCON API failed (SAP_ERROR)
  | 'SRFC_DELETE_FAILED'         // delete through the UCON API failed (SAP_ERROR)
  // OAuth 2.0 client profile (OA2P) ICF /oa2p route — local-extension oa2p-v1 document
  | 'OA2P_OBJECT_NOT_FOUND'      // profile does not exist (GET / DELETE) (NOT_FOUND)
  | 'OA2P_NAME_INVALID'          // profile name empty, >30 chars, or illegal characters (VALIDATION_ERROR)
  | 'OA2P_INVALID_PAYLOAD'       // malformed JSON body / unknown service provider type (VALIDATION_ERROR)
  | 'OA2P_PROFILE_IN_USE'        // profile still assigned to OAuth 2.0 clients (VALIDATION_ERROR)
  | 'OA2P_PACKAGE_INVALID'       // target package does not exist (VALIDATION_ERROR)
  | 'OA2P_TRANSPORT_REQUIRED'    // transportable package without a transport request (VALIDATION_ERROR)
  | 'OA2P_PACKAGE_ASSIGN_FAILED' // RS_CORR_INSERT failed to record TADIR/CTS (SAP_ERROR)
  | 'OA2P_NOT_AUTHORIZED'        // missing package/transport authorization (AUTH_ERROR)
  | 'OA2P_LOCK_FAILED'           // profile locked by another user (LOCKED)
  | 'OA2P_WRITE_FAILED'          // create/update through the persistence classes failed (SAP_ERROR)
  | 'OA2P_READ_FAILED'           // read through the persistence classes failed (SAP_ERROR)
  | 'OA2P_DELETE_FAILED'         // delete through the persistence classes failed (SAP_ERROR)
  // UCON HTTP service (UCON_HTTP) ICF /ucon_http route — local-extension ucon_http-v1 document
  | 'UCON_HTTP_OBJECT_NOT_FOUND'   // service does not exist (GET / DELETE) (NOT_FOUND)
  | 'UCON_HTTP_NAME_INVALID'       // service name empty, >30 chars, or illegal characters (VALIDATION_ERROR)
  | 'UCON_HTTP_INVALID_PAYLOAD'    // malformed JSON body / invalid handler list (VALIDATION_ERROR)
  | 'UCON_HTTP_HANDLER_NOT_FOUND'  // handler class does not exist in the target system (VALIDATION_ERROR)
  | 'UCON_HTTP_PACKAGE_INVALID'    // target package does not exist (VALIDATION_ERROR)
  | 'UCON_HTTP_TRANSPORT_REQUIRED' // transportable package without a transport request (VALIDATION_ERROR)
  | 'UCON_HTTP_WRITE_FAILED'       // create/update through the UCON HTTP API failed (SAP_ERROR)
  | 'UCON_HTTP_READ_FAILED'        // read through the UCON HTTP API failed (SAP_ERROR)
  | 'UCON_HTTP_DELETE_FAILED'      // delete through the UCON HTTP API failed (SAP_ERROR)
  | 'UCON_HTTP_API_UNAVAILABLE'    // release lacks the UCON HTTP service API (VALIDATION_ERROR)
  // JOBD (application job definition) ICF route — local-extension jobd-v1 document
  | 'JOBD_INVALID_PAYLOAD'      // malformed JSON body / not a jobd-v1 document (VALIDATION_ERROR)
  | 'JOBD_SERVICE_INVALID'      // route name missing / malformed path (VALIDATION_ERROR)
  | 'JOBD_NAME_INVALID'         // name empty, >32 chars, illegal characters, or payload/URL mismatch (VALIDATION_ERROR)
  | 'JOBD_NOT_FOUND'            // job definition does not exist (NOT_FOUND)
  | 'JOBD_ALREADY_EXISTS'       // create of an existing job definition (VALIDATION_ERROR)
  | 'JOBD_PACKAGE_REQUIRED'     // create without a package (VALIDATION_ERROR)
  | 'JOBD_TRANSPORT_REQUIRED'   // non-local package write/delete without a request (VALIDATION_ERROR)
  | 'JOBD_TRANSPORT_INVALID'    // request number malformed (VALIDATION_ERROR)
  | 'JOBD_PACKAGE_ERROR'        // TADIR/package recording failed (SAP_ERROR)
  | 'JOBD_NOT_AUTHORIZED'       // TADIR/transport permission failure (AUTH_ERROR)
  | 'JOBD_WRITE_FAILED'         // CL_JR_JOB_DEFINITION save failure (SAP_ERROR)
  | 'JOBD_READ_FAILED'          // CL_JR_JOB_DEFINITION read failure (SAP_ERROR)
  | 'JOBD_LOCKED'               // foreign lock on the job definition (LOCKED)
  | 'JOBD_UNSUPPORTED'          // release lacks CL_JR_JOB_DEFINITION (VALIDATION_ERROR)
  // ICF route dispatch — HTTP method not supported by the endpoint (e.g. 405)
  | 'METHOD_NOT_ALLOWED'        // ICF route received an unsupported HTTP method (VALIDATION_ERROR)
  ;

const CATEGORY_OF_CODE: Record<ErrorCode, ErrorCategory> = {
  UNKNOWN: 'UNKNOWN',
  CONFIG_ERROR: 'CONFIG_ERROR',
  SAP_ERROR: 'SAP_ERROR',
  TLS_ERROR: 'TLS_ERROR',
  AUTH_ERROR: 'AUTH_ERROR',
  USAGE: 'USAGE',
  INVALID_ARGUMENT: 'USAGE',
  FILE_PARSE_ERROR: 'USAGE',
  OVERWRITE_REQUIRED: 'USAGE',
  MISSING_TRANSPORT: 'USAGE',
  DELETE_FAILED: 'SAP_ERROR',
  OBJECT_NOT_FOUND: 'NOT_FOUND',
  AMBIGUOUS_OBJECT: 'NOT_FOUND',
  NOT_FOUND: 'NOT_FOUND',
  LOCK_FAILED: 'LOCKED',
  LOCKED: 'LOCKED',
  ACTIVATION_FAILED: 'VALIDATION_ERROR',
  SYNTAX_ERROR: 'VALIDATION_ERROR',
  NO_TRANSPORT: 'VALIDATION_ERROR',
  TRANSPORT_CREATE_FAILED: 'VALIDATION_ERROR',
  TRANSPORT_NOT_FOUND: 'VALIDATION_ERROR',
  CREATE_FAILED: 'VALIDATION_ERROR',
  DDIC_NOT_SUPPORTED: 'VALIDATION_ERROR',
  DDIC_TABL_FORMAT_UNSUPPORTED: 'VALIDATION_ERROR',
  DTEL_CATEGORY_UNSUPPORTED: 'VALIDATION_ERROR',
  TABL_FOREIGN_KEY_UNSUPPORTED: 'VALIDATION_ERROR',
  TTYP_ROW_STRUCTURE_UNSUPPORTED: 'VALIDATION_ERROR',
  TABT_VALIDATION_FAILED: 'VALIDATION_ERROR',
  DDIC_CREATE_FAILED: 'SAP_ERROR',
  DDIC_OBJECT_NOT_FOUND: 'NOT_FOUND',
  TYPE_NOT_SUPPORTED: 'VALIDATION_ERROR',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  PULL_PARTIAL_FAILURE: 'VALIDATION_ERROR',
  OBJECT_EXISTS: 'USAGE',
  FILE_EXISTS: 'USAGE',
  PUSH_FAILED: 'VALIDATION_ERROR',
  READONLY_METADATA: 'VALIDATION_ERROR',
  TEST_FAILED: 'VALIDATION_ERROR',
  COMMAND_MOVED: 'VALIDATION_ERROR',
  // mappings
  METHOD_FAILED: 'VALIDATION_ERROR',
  METHOD_NOT_SUPPORTED: 'VALIDATION_ERROR',
  CLASS_NOT_RUNNABLE: 'VALIDATION_ERROR',
  LOCAL_CLASS_NOT_RUNNABLE: 'SAP_ERROR',
  OBJECT_NOT_ACTIVE: 'SAP_ERROR',
  WRAPPER_NOT_DEPLOYED: 'NOT_FOUND',
  ICF_IDENTITY_UNAVAILABLE: 'NOT_FOUND',
  TIMEOUT: 'SAP_ERROR',
  WRAPPER_INPUT_UNAVAILABLE: 'SAP_ERROR',
  // mappings
  TABLE_NOT_FOUND: 'NOT_FOUND',
  SENSITIVE_TABLE: 'VALIDATION_ERROR',
  GATE_FAILED: 'VALIDATION_ERROR',
  TIER_BLOCKED: 'VALIDATION_ERROR',
  REPORT_NOT_FOUND: 'NOT_FOUND',
  REPORT_NOT_EXECUTABLE: 'VALIDATION_ERROR',
  REPORT_RUN_FAILED: 'SAP_ERROR',
  REPORT_NO_LIST_OUTPUT: 'SAP_ERROR',
  TABLE_TYPE_NOT_SUPPORTED: 'VALIDATION_ERROR',
  INVALID_FIELD: 'VALIDATION_ERROR',
  INVALID_WHERE: 'VALIDATION_ERROR',
  LIMIT_EXCEEDED: 'VALIDATION_ERROR',
  OFFSET_EXCEEDED: 'VALIDATION_ERROR',
  QUERY_FAILED: 'SAP_ERROR',
  // mappings
  HTTP_CREATE_FAILED: 'SAP_ERROR',
  HTTP_OBJECT_NOT_FOUND: 'NOT_FOUND',
  HTTP_SERVICE_INVALID: 'VALIDATION_ERROR',
  HTTP_PACKAGE_NOT_SUPPORTED: 'VALIDATION_ERROR',
  HTTP_SERVICE_HAS_CHILDREN: 'VALIDATION_ERROR',
  HTTP_SERVICE_ROOT_NODE: 'VALIDATION_ERROR',
  HTTP_SERVICE_NOT_AUTHORIZED: 'AUTH_ERROR',
  HTTP_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  HTTP_DELETE_FAILED: 'SAP_ERROR',
  // — ENQU / NROB ICF routes
  ENQU_CREATE_FAILED: 'SAP_ERROR',
  ENQU_PUSH_FAILED: 'SAP_ERROR',
  ENQU_PACKAGE_NOT_SUPPORTED: 'VALIDATION_ERROR',
  ENQU_NAME_INVALID: 'VALIDATION_ERROR',
  ENQU_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  ENQU_DELETE_FAILED: 'SAP_ERROR',
  ENQU_NOT_AUTHORIZED: 'AUTH_ERROR',
  NROB_CREATE_FAILED: 'SAP_ERROR',
  NROB_PUSH_FAILED: 'SAP_ERROR',
  NROB_PACKAGE_NOT_SUPPORTED: 'VALIDATION_ERROR',
  NROB_NAME_INVALID: 'VALIDATION_ERROR',
  NROB_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  NROB_DELETE_FAILED: 'SAP_ERROR',
  ENQU_NOT_IMPLEMENTED: 'SAP_ERROR',
  NROB_NOT_IMPLEMENTED: 'SAP_ERROR',
  TABL_DDL_INVALID: 'VALIDATION_ERROR',
  TABL_ARTIFACT_INCOMPLETE: 'VALIDATION_ERROR',
  TABL_DDL_PARSE_FAILED: 'NOT_FOUND',
  // tcode
  TCODE_NOT_FOUND: 'NOT_FOUND',
  TCODE_NOT_AUTHORIZED: 'AUTH_ERROR',
  // TRAN
  TRAN_OBJECT_NOT_FOUND: 'NOT_FOUND',
  TRAN_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  TRAN_NAME_MISMATCH: 'VALIDATION_ERROR',
  TRAN_SERVICE_INVALID: 'VALIDATION_ERROR',
  TRAN_TYPE_INVALID: 'VALIDATION_ERROR',
  TRAN_DESCRIPTION_REQUIRED: 'VALIDATION_ERROR',
  TRAN_DESCRIPTION_TOO_LONG: 'VALIDATION_ERROR',
  TRAN_PROGRAM_REQUIRED: 'VALIDATION_ERROR',
  TRAN_DYNNR_INVALID: 'VALIDATION_ERROR',
  TRAN_PARENT_REQUIRED: 'VALIDATION_ERROR',
  TRAN_VARIANT_REQUIRED: 'VALIDATION_ERROR',
  TRAN_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  TRAN_OO_NOT_SUPPORTED: 'VALIDATION_ERROR',
  TRAN_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  TRAN_NOT_AUTHORIZED: 'AUTH_ERROR',
  TRAN_WRITE_CANCELLED: 'SAP_ERROR',
  TRAN_PACKAGE_INVALID: 'VALIDATION_ERROR',
  TRAN_PACKAGE_ASSIGN_FAILED: 'SAP_ERROR',
  TRAN_NAME_NOT_ALLOWED: 'VALIDATION_ERROR',
  TRAN_NAME_CONFLICT: 'VALIDATION_ERROR',
  TRAN_OBJECT_INCONSISTENT: 'SAP_ERROR',
  TRAN_DB_ACCESS_ERROR: 'SAP_ERROR',
  TRAN_WRITE_FAILED: 'SAP_ERROR',
  TRAN_TSTCC_WRITE_FAILED: 'SAP_ERROR',
  TRAN_AUTH_WRITE_FAILED: 'SAP_ERROR',
  TRAN_TADIR_DELETE_FAILED: 'SAP_ERROR',
  // VIEW
  VIEW_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  VIEW_NAME_INVALID: 'VALIDATION_ERROR',
  VIEW_TYPE_INVALID: 'VALIDATION_ERROR',
  VIEW_REQUIRED_FIELD: 'VALIDATION_ERROR',
  VIEW_TABLE_NOT_FOUND: 'NOT_FOUND',
  VIEW_FIELD_INVALID: 'VALIDATION_ERROR',
  VIEW_INCONSISTENT: 'VALIDATION_ERROR',
  VIEW_WRITE_REFUSED: 'VALIDATION_ERROR',
  VIEW_WRITE_FAILED: 'SAP_ERROR',
  VIEW_ACTIVATION_FAILED: 'SAP_ERROR',
  VIEW_NOT_AUTHORIZED: 'AUTH_ERROR',
  VIEW_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  VIEW_PACKAGE_ASSIGN_FAILED: 'SAP_ERROR',
  VIEW_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  VIEW_DELETE_FAILED: 'SAP_ERROR',
  // SHLP
  SHLP_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  SHLP_NAME_INVALID: 'VALIDATION_ERROR',
  SHLP_KIND_INVALID: 'VALIDATION_ERROR',
  SHLP_REQUIRED_FIELD: 'VALIDATION_ERROR',
  SHLP_SELECTION_METHOD_NOT_FOUND: 'NOT_FOUND',
  SHLP_FIELD_INVALID: 'VALIDATION_ERROR',
  SHLP_INCLUDED_NOT_FOUND: 'NOT_FOUND',
  SHLP_INCONSISTENT: 'VALIDATION_ERROR',
  SHLP_WRITE_REFUSED: 'VALIDATION_ERROR',
  SHLP_WRITE_FAILED: 'SAP_ERROR',
  SHLP_ACTIVATION_FAILED: 'SAP_ERROR',
  SHLP_NOT_AUTHORIZED: 'AUTH_ERROR',
  SHLP_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  SHLP_PACKAGE_ASSIGN_FAILED: 'SAP_ERROR',
  SHLP_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  SHLP_DELETE_FAILED: 'SAP_ERROR',
  // AUTH
  AUTH_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  AUTH_NAME_INVALID: 'VALIDATION_ERROR',
  AUTH_NOT_FOUND: 'NOT_FOUND',
  AUTH_ALREADY_EXISTS: 'VALIDATION_ERROR',
  AUTH_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  AUTH_TRANSPORT_INVALID: 'VALIDATION_ERROR',
  AUTH_PACKAGE_ERROR: 'SAP_ERROR',
  AUTH_NOT_AUTHORIZED: 'AUTH_ERROR',
  AUTH_WRITE_FAILED: 'SAP_ERROR',
  AUTH_READ_FAILED: 'SAP_ERROR',
  AUTH_LOCKED: 'LOCKED',
  AUTH_DELETE_REFUSED: 'VALIDATION_ERROR',
  AUTH_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  AUTH_DELETE_FAILED: 'SAP_ERROR',
  AUTH_UNSUPPORTED: 'VALIDATION_ERROR',
  AUTH_NOT_IMPLEMENTED: 'SAP_ERROR',
  // SUSC
  SUSC_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  SUSC_NAME_INVALID: 'VALIDATION_ERROR',
  SUSC_NOT_FOUND: 'NOT_FOUND',
  SUSC_ALREADY_EXISTS: 'VALIDATION_ERROR',
  SUSC_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  SUSC_TRANSPORT_INVALID: 'VALIDATION_ERROR',
  SUSC_PACKAGE_ERROR: 'SAP_ERROR',
  SUSC_NOT_AUTHORIZED: 'AUTH_ERROR',
  SUSC_WRITE_FAILED: 'SAP_ERROR',
  SUSC_READ_FAILED: 'SAP_ERROR',
  SUSC_LOCKED: 'LOCKED',
  SUSC_DELETE_REFUSED: 'VALIDATION_ERROR',
  SUSC_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  SUSC_DELETE_FAILED: 'SAP_ERROR',
  SUSC_UNSUPPORTED: 'VALIDATION_ERROR',
  SUSC_NOT_IMPLEMENTED: 'SAP_ERROR',
  // SUCU
  SUCU_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  SUCU_NAME_INVALID: 'VALIDATION_ERROR',
  SUCU_NOT_FOUND: 'NOT_FOUND',
  SUCU_ALREADY_EXISTS: 'VALIDATION_ERROR',
  SUCU_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  SUCU_TRANSPORT_INVALID: 'VALIDATION_ERROR',
  SUCU_PACKAGE_ERROR: 'SAP_ERROR',
  SUCU_NOT_AUTHORIZED: 'AUTH_ERROR',
  SUCU_WRITE_FAILED: 'SAP_ERROR',
  SUCU_READ_FAILED: 'SAP_ERROR',
  SUCU_LOCKED: 'LOCKED',
  SUCU_DELETE_REFUSED: 'VALIDATION_ERROR',
  SUCU_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  SUCU_DELETE_FAILED: 'SAP_ERROR',
  SUCU_UNSUPPORTED: 'VALIDATION_ERROR',
  SUCU_NOT_IMPLEMENTED: 'SAP_ERROR',
  // SUSH
  SUSH_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  SUSH_NAME_INVALID: 'VALIDATION_ERROR',
  SUSH_NOT_FOUND: 'NOT_FOUND',
  SUSH_ALREADY_EXISTS: 'VALIDATION_ERROR',
  SUSH_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  SUSH_TRANSPORT_INVALID: 'VALIDATION_ERROR',
  SUSH_PACKAGE_ERROR: 'SAP_ERROR',
  SUSH_NOT_AUTHORIZED: 'AUTH_ERROR',
  SUSH_WRITE_FAILED: 'SAP_ERROR',
  SUSH_READ_FAILED: 'SAP_ERROR',
  SUSH_LOCKED: 'LOCKED',
  SUSH_DELETE_REFUSED: 'VALIDATION_ERROR',
  SUSH_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  SUSH_DELETE_FAILED: 'SAP_ERROR',
  SUSH_UNSUPPORTED: 'VALIDATION_ERROR',
  SUSH_NOT_IMPLEMENTED: 'SAP_ERROR',
  // SUSO
  SUSO_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  SUSO_NAME_INVALID: 'VALIDATION_ERROR',
  SUSO_NOT_FOUND: 'NOT_FOUND',
  SUSO_ALREADY_EXISTS: 'VALIDATION_ERROR',
  SUSO_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  SUSO_TRANSPORT_INVALID: 'VALIDATION_ERROR',
  SUSO_PACKAGE_ERROR: 'SAP_ERROR',
  SUSO_NOT_AUTHORIZED: 'AUTH_ERROR',
  SUSO_WRITE_FAILED: 'SAP_ERROR',
  SUSO_READ_FAILED: 'SAP_ERROR',
  SUSO_LOCKED: 'LOCKED',
  SUSO_DELETE_REFUSED: 'VALIDATION_ERROR',
  SUSO_DELETE_UNSUPPORTED: 'VALIDATION_ERROR',
  SUSO_DELETE_FAILED: 'SAP_ERROR',
  SUSO_UNSUPPORTED: 'VALIDATION_ERROR',
  SUSO_NOT_IMPLEMENTED: 'SAP_ERROR',
  // AFF
  AFF_SCHEMA_MISSING: 'VALIDATION_ERROR',
  AFF_SCHEMA_INVALID: 'VALIDATION_ERROR',
  AFF_SCHEMA_COMPILE_ERROR: 'VALIDATION_ERROR',
  AFF_FIXTURE_INVALID: 'VALIDATION_ERROR',
  // generic AFF-over-ICF channel
  AFF_NOT_FOUND: 'NOT_FOUND',
  AFF_SERVICE_INVALID: 'VALIDATION_ERROR',
  AFF_UNSUPPORTED: 'SAP_ERROR',
  AFF_WRITE_UNSUPPORTED: 'SAP_ERROR',
  AFF_DELETE_UNSUPPORTED: 'SAP_ERROR',
  AFF_TYPE_INVALID: 'VALIDATION_ERROR',
  AFF_NAME_INVALID: 'VALIDATION_ERROR',
  AFF_READ_FAILED: 'SAP_ERROR',
  AFF_ALREADY_EXISTS: 'VALIDATION_ERROR',
  AFF_PACKAGE_REQUIRED: 'VALIDATION_ERROR',
  AFF_FILE_INVALID: 'VALIDATION_ERROR',
  AFF_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  AFF_LOCKED: 'LOCKED',
  AFF_WRITE_FAILED: 'SAP_ERROR',
  AFF_ACTIVATION_FAILED: 'VALIDATION_ERROR',
  AFF_DELETE_FAILED: 'SAP_ERROR',
  DOCU_PUSH_FAILED: 'SAP_ERROR',
  SESSION_JAR_DECRYPT_FAILED: 'VALIDATION_ERROR',
  SESSION_INVALID: 'VALIDATION_ERROR',
  SESSION_REUSE_UNSUPPORTED: 'VALIDATION_ERROR',
  // 2 reserved-range categories
  CHANNEL_DETECTION_FAILED: 'CHANNEL_DETECT',
  DDLS_NOT_SUPPORTED_ON_ECC: 'DDLS_NOT_SUPPORTED',
  // bundled-service deploy merge
  DEPLOY_MANIFEST_INVALID: 'VALIDATION_ERROR',
  DEPLOY_MERGE_FAILED: 'VALIDATION_ERROR',
  // XSLT
  XSLT_OBJECT_NOT_FOUND: 'NOT_FOUND',
  XSLT_CREATE_FAILED: 'SAP_ERROR',
  XSLT_PUSH_FAILED: 'SAP_ERROR',
  XSLT_DELETE_FAILED: 'SAP_ERROR',
  XSLT_LOAD_FAILED: 'SAP_ERROR',
  XSLT_WRITE_CANCELLED: 'SAP_ERROR',
  XSLT_NOT_AUTHORIZED: 'AUTH_ERROR',
  XSLT_ACTIVATION_FAILED: 'VALIDATION_ERROR',
  XSLT_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  XSLT_SERVICE_INVALID: 'VALIDATION_ERROR',
  XSLT_NAME_INVALID: 'VALIDATION_ERROR',
  XSLT_NAME_MISMATCH: 'VALIDATION_ERROR',
  XSLT_DESCRIPTION_REQUIRED: 'VALIDATION_ERROR',
  XSLT_DESCRIPTION_TOO_LONG: 'VALIDATION_ERROR',
  XSLT_SOURCE_REQUIRED: 'VALIDATION_ERROR',
  XSLT_SOURCE_LINE_TOO_LONG: 'VALIDATION_ERROR',
  XSLT_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  XSLT_OBJECT_EXISTS: 'SAP_ERROR',
  DSFD_FEATURE_NOT_ENABLED: 'VALIDATION_ERROR',
  DRTY_FEATURE_NOT_ENABLED: 'VALIDATION_ERROR',
  // — UCON RFC services (SRFC)
  SRFC_OBJECT_NOT_FOUND: 'NOT_FOUND',
  SRFC_NAME_INVALID: 'VALIDATION_ERROR',
  SRFC_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  SRFC_FUNCTION_NOT_FOUND: 'VALIDATION_ERROR',
  SRFC_FUNCTION_NOT_RFC_ENABLED: 'VALIDATION_ERROR',
  SRFC_PROFILE_NOT_FOUND: 'VALIDATION_ERROR',
  SRFC_PACKAGE_INVALID: 'VALIDATION_ERROR',
  SRFC_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  SRFC_PACKAGE_ASSIGN_FAILED: 'SAP_ERROR',
  SRFC_NOT_AUTHORIZED: 'AUTH_ERROR',
  SRFC_LOCK_FAILED: 'LOCKED',
  SRFC_ALREADY_EXISTS: 'VALIDATION_ERROR',
  SRFC_WRITE_FAILED: 'SAP_ERROR',
  SRFC_READ_FAILED: 'SAP_ERROR',
  SRFC_DELETE_FAILED: 'SAP_ERROR',
  // — OAuth 2.0 client profiles (OA2P)
  OA2P_OBJECT_NOT_FOUND: 'NOT_FOUND',
  OA2P_NAME_INVALID: 'VALIDATION_ERROR',
  OA2P_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  OA2P_PROFILE_IN_USE: 'VALIDATION_ERROR',
  OA2P_PACKAGE_INVALID: 'VALIDATION_ERROR',
  OA2P_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  OA2P_PACKAGE_ASSIGN_FAILED: 'SAP_ERROR',
  OA2P_NOT_AUTHORIZED: 'AUTH_ERROR',
  OA2P_LOCK_FAILED: 'LOCKED',
  OA2P_WRITE_FAILED: 'SAP_ERROR',
  OA2P_READ_FAILED: 'SAP_ERROR',
  OA2P_DELETE_FAILED: 'SAP_ERROR',
  // — UCON HTTP services (UCON_HTTP)
  UCON_HTTP_OBJECT_NOT_FOUND: 'NOT_FOUND',
  UCON_HTTP_NAME_INVALID: 'VALIDATION_ERROR',
  UCON_HTTP_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  UCON_HTTP_HANDLER_NOT_FOUND: 'VALIDATION_ERROR',
  UCON_HTTP_PACKAGE_INVALID: 'VALIDATION_ERROR',
  UCON_HTTP_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  UCON_HTTP_WRITE_FAILED: 'SAP_ERROR',
  UCON_HTTP_READ_FAILED: 'SAP_ERROR',
  UCON_HTTP_DELETE_FAILED: 'SAP_ERROR',
  UCON_HTTP_API_UNAVAILABLE: 'VALIDATION_ERROR',
  // — SM59 HTTP destinations
  SM59_OBJECT_NOT_FOUND: 'NOT_FOUND',
  SM59_TYPE_NOT_SUPPORTED: 'VALIDATION_ERROR',
  SM59_NAME_INVALID: 'VALIDATION_ERROR',
  SM59_UNSUPPORTED: 'VALIDATION_ERROR',
  SM59_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  SM59_WRITE_FAILED: 'SAP_ERROR',
  SM59_READ_FAILED: 'SAP_ERROR',
  // — JOBD application job definitions
  JOBD_INVALID_PAYLOAD: 'VALIDATION_ERROR',
  JOBD_SERVICE_INVALID: 'VALIDATION_ERROR',
  JOBD_NAME_INVALID: 'VALIDATION_ERROR',
  JOBD_NOT_FOUND: 'NOT_FOUND',
  JOBD_ALREADY_EXISTS: 'VALIDATION_ERROR',
  JOBD_PACKAGE_REQUIRED: 'VALIDATION_ERROR',
  JOBD_TRANSPORT_REQUIRED: 'VALIDATION_ERROR',
  JOBD_TRANSPORT_INVALID: 'VALIDATION_ERROR',
  JOBD_PACKAGE_ERROR: 'SAP_ERROR',
  JOBD_NOT_AUTHORIZED: 'AUTH_ERROR',
  JOBD_WRITE_FAILED: 'SAP_ERROR',
  JOBD_READ_FAILED: 'SAP_ERROR',
  JOBD_LOCKED: 'LOCKED',
  JOBD_UNSUPPORTED: 'VALIDATION_ERROR',
  METHOD_NOT_ALLOWED: 'VALIDATION_ERROR',
};

export function categoryOf(code: ErrorCode): ErrorCategory {
  return CATEGORY_OF_CODE[code];
}