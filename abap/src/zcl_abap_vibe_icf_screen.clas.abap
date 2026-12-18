CLASS zcl_abap_vibe_icf_screen DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    " Read one Dynpro screen detail: header summary, D021S field list and
    " D022S flow logic (via the standard RPY_DYNPRO_READ reader).
    CLASS-METHODS dispatch_screen
      IMPORTING io_server TYPE REF TO if_http_server
                iv_path   TYPE string
                iv_method TYPE string.
  PRIVATE SECTION.
    TYPES:
      ty_raw1 TYPE x LENGTH 1,
      BEGIN OF ty_header,
        type           TYPE string,
        next_screen    TYPE string,
        description    TYPE string,
        screen_group   TYPE string,
        lines          TYPE i,
        columns        TYPE i,
      END OF ty_header,
      BEGIN OF ty_field,
        name           TYPE string,
        line           TYPE i,
        column         TYPE i,
        length         TYPE i,
        data_type      TYPE string,
        type_code      TYPE string,
        color          TYPE string,
        label          TYPE string,
      END OF ty_field,
      tt_fields TYPE STANDARD TABLE OF ty_field WITH EMPTY KEY,
      tt_flow TYPE STANDARD TABLE OF string WITH EMPTY KEY,
      BEGIN OF ty_screen_data,
        program        TYPE string,
        screen         TYPE string,
        header         TYPE ty_header,
        fields         TYPE tt_fields,
        flow_logic     TYPE tt_flow,
      END OF ty_screen_data,
      BEGIN OF ty_screen,
        status         TYPE string,
        data           TYPE ty_screen_data,
      END OF ty_screen.
    CLASS-METHODS raw_to_int
      IMPORTING iv_raw          TYPE ty_raw1
      RETURNING VALUE(rv_value) TYPE i.
    CLASS-METHODS trim_text
      IMPORTING iv_value         TYPE string
      RETURNING VALUE(rv_text)   TYPE string.
ENDCLASS.

CLASS zcl_abap_vibe_icf_screen IMPLEMENTATION.
  METHOD dispatch_screen.
    IF iv_method <> 'GET'.
      zcl_abap_vibe_icf_response=>respond_error( io_server = io_server
                     iv_status = 405
                     iv_reason = 'Method Not Allowed'
                     iv_code   = 'METHOD_NOT_ALLOWED'
                     iv_msg    = 'GET only on /screen?program=<program>&screen=<dynnr>' ).
      RETURN.
    ENDIF.

    DATA(lv_query) = io_server->request->get_header_field( '~query_string' ).
    DATA(lv_program) = to_upper( zcl_abap_vibe_icf_response=>query_param( iv_query = lv_query iv_name = 'program' ) ).
    DATA(lv_screen) = to_upper( zcl_abap_vibe_icf_response=>query_param( iv_query = lv_query iv_name = 'screen' ) ).

    IF lv_program IS INITIAL OR lv_screen IS INITIAL.
      zcl_abap_vibe_icf_response=>respond_error( io_server = io_server
                     iv_status = 400
                     iv_reason = 'Bad Request'
                     iv_code   = 'INVALID_ARGUMENT'
                     iv_msg    = 'program and screen query parameters are required' ).
      RETURN.
    ENDIF.

    IF strlen( lv_program ) > 40 OR lv_program CN 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_/'.
      zcl_abap_vibe_icf_response=>respond_error( io_server = io_server
                     iv_status = 400
                     iv_reason = 'Bad Request'
                     iv_code   = 'INVALID_ARGUMENT'
                     iv_msg    = |invalid program name '{ lv_program }'| ).
      RETURN.
    ENDIF.

    IF strlen( lv_screen ) > 4 OR lv_screen CN '0123456789'.
      zcl_abap_vibe_icf_response=>respond_error( io_server = io_server
                     iv_status = 400
                     iv_reason = 'Bad Request'
                     iv_code   = 'INVALID_ARGUMENT'
                     iv_msg    = |invalid screen number '{ lv_screen }' (expected 1-4 digits)| ).
      RETURN.
    ENDIF.
    DO 4 - strlen( lv_screen ) TIMES.
      lv_screen = '0' && lv_screen.
    ENDDO.

    DATA lv_prog_key TYPE d020s-prog.
    DATA lv_dynnr_key TYPE d020s-dnum.
    lv_prog_key = lv_program.
    lv_dynnr_key = lv_screen.
    DATA ls_rpy_header TYPE rpy_dyhead.
    DATA lt_fields TYPE TABLE OF d021s.
    DATA lt_flow TYPE TABLE OF rpy_dyflow.
    DATA ls_source TYPE d021s.
    DATA ls_flow_line TYPE rpy_dyflow.

    CALL FUNCTION 'RPY_DYNPRO_READ'
      EXPORTING
        progname = lv_prog_key
        dynnr    = lv_dynnr_key
      IMPORTING
        header   = ls_rpy_header
      TABLES
        fields_list = lt_fields
        flow_logic  = lt_flow
      EXCEPTIONS
        cancelled        = 1
        not_found        = 2
        permission_error = 3
        OTHERS           = 4.

    IF sy-subrc = 2.
      zcl_abap_vibe_icf_response=>respond_error( io_server = io_server
                     iv_status = 404
                     iv_reason = 'Not Found'
                     iv_code   = 'SCREEN_NOT_FOUND'
                     iv_msg    = |screen { lv_screen } of program { lv_program } was not found| ).
      RETURN.
    ELSEIF sy-subrc = 3.
      zcl_abap_vibe_icf_response=>respond_error( io_server = io_server
                     iv_status = 403
                     iv_reason = 'Forbidden'
                     iv_code   = 'SCREEN_PERMISSION_ERROR'
                     iv_msg    = |not authorized to read screen { lv_screen } of program { lv_program }| ).
      RETURN.
    ELSEIF sy-subrc <> 0.
      zcl_abap_vibe_icf_response=>respond_error( io_server = io_server
                     iv_status = 500
                     iv_reason = 'Internal Server Error'
                     iv_code   = 'SCREEN_READ_FAILED'
                     iv_msg    = |RPY_DYNPRO_READ failed for { lv_program } screen { lv_screen } (subrc { sy-subrc })| ).
      RETURN.
    ENDIF.

    DATA ls_response TYPE ty_screen.
    ls_response-status = 'success'.
    ls_response-data-program = lv_program.
    ls_response-data-screen = lv_screen.
    ls_response-data-header = VALUE ty_header(
      type         = trim_text( CONV string( ls_rpy_header-type ) )
      next_screen  = trim_text( CONV string( ls_rpy_header-nextscreen ) )
      description  = trim_text( CONV string( ls_rpy_header-descript ) )
      screen_group = trim_text( CONV string( ls_rpy_header-screen_grp ) )
      lines        = ls_rpy_header-lines
      columns      = ls_rpy_header-columns ).

    LOOP AT lt_fields INTO ls_source.
      APPEND VALUE ty_field(
        name       = trim_text( CONV string( ls_source-fnam ) )
        line       = raw_to_int( ls_source-line )
        column     = raw_to_int( ls_source-coln )
        length     = raw_to_int( ls_source-leng )
        data_type  = trim_text( CONV string( ls_source-type ) )
        type_code  = trim_text( CONV string( ls_source-ltyp ) )
        color      = trim_text( CONV string( ls_source-colr ) )
        label      = trim_text( CONV string( ls_source-stxt ) ) ) TO ls_response-data-fields.
    ENDLOOP.

    LOOP AT lt_flow INTO ls_flow_line.
      APPEND trim_text( CONV string( ls_flow_line-line ) ) TO ls_response-data-flow_logic.
    ENDLOOP.
    " Drop trailing blank flow-logic lines while keeping line positions intact.
    DATA(lv_last) = lines( ls_response-data-flow_logic ).
    WHILE lv_last > 0.
      READ TABLE ls_response-data-flow_logic INDEX lv_last INTO DATA(lv_last_line).
      IF sy-subrc = 0 AND lv_last_line IS INITIAL.
        DELETE ls_response-data-flow_logic INDEX lv_last.
        lv_last = lv_last - 1.
      ELSE.
        EXIT.
      ENDIF.
    ENDWHILE.

    zcl_abap_vibe_icf_response=>respond_json( io_server = io_server
                  iv_status = 200
                  iv_reason = 'OK'
                  is_payload = ls_response ).
  ENDMETHOD.

  METHOD raw_to_int.
    DATA lv_hex TYPE string.
    lv_hex = to_upper( CONV string( iv_raw ) ).
    DATA lv_value TYPE i.
    DATA lv_index TYPE i.
    DATA lv_length TYPE i.
    lv_length = strlen( lv_hex ).
    WHILE lv_index < lv_length.
      DATA(lv_char) = substring( val = lv_hex off = lv_index len = 1 ).
      DATA(lv_pos) = find( val = '0123456789ABCDEF' sub = lv_char ).
      IF lv_pos >= 0.
        lv_value = lv_value * 16 + lv_pos.
      ENDIF.
      lv_index = lv_index + 1.
    ENDWHILE.
    rv_value = lv_value.
  ENDMETHOD.

  METHOD trim_text.
    DATA lv_text TYPE string.
    lv_text = iv_value.
    SHIFT lv_text RIGHT DELETING TRAILING space.
    rv_text = lv_text.
  ENDMETHOD.
ENDCLASS.
