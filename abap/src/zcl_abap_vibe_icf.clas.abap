CLASS zcl_abap_vibe_icf DEFINITION PUBLIC CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_http_extension.
  PRIVATE SECTION.
ENDCLASS.

CLASS zcl_abap_vibe_icf IMPLEMENTATION.
  METHOD if_http_extension~handle_request.
    " Stateless service: every route does its work inside one request (locks are
    " taken and released in the same call). Keeping the HTTP session stateful
    " left one user session per CLI command in SM04, so mark it stateless here.
    server->set_session_stateful( stateful = if_http_server=>co_disabled ).

    DATA(lv_path) = server->request->get_header_field( '~path_info' ).
    DATA(lv_method) = server->request->get_method( ).
    DATA(lv_body) = server->request->get_cdata( ).

    IF lv_path IS INITIAL OR lv_path = '/'.
      zcl_abap_vibe_icf_response=>handle_root( io_server = server iv_method = lv_method ).
    ELSEIF lv_path CP '/aff/*'.
      " Generic AFF object endpoint (APLO/CHDO/EVTB/SMBC/ENHO/ENHS). Every
      " AFF framework call inside the helper is dynamic, so this handler still
      " compiles on releases without SAFF_CORE; the route then answers
      " AFF_UNSUPPORTED instead of failing deployment.
      TRY.
          zcl_abap_vibe_icf_aff=>dispatch_aff( io_server = server
                                                    iv_path   = lv_path
                                                    iv_method = lv_method
                                                    iv_body   = lv_body ).
        CATCH cx_root INTO DATA(lx_aff_dispatch).
          zcl_abap_vibe_icf_response=>respond_error( io_server = server
                                       iv_status = 500
                                       iv_reason = 'Internal Server Error'
                                       iv_code   = 'AFF_DISPATCH_FAILED'
                                       iv_msg    = |dispatch_aff runtime error: { lx_aff_dispatch->get_text( ) }| ).
      ENDTRY.
    ELSEIF lv_path CP '/ddic/*'.
      zcl_abap_vibe_icf_ddic=>dispatch_ddic( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/textpool/*'.
      zcl_abap_vibe_icf_textpool=>dispatch_textpool( io_server = server iv_path = lv_path iv_method = lv_method ).
    ELSEIF lv_path CP '/http/*'.
      zcl_abap_vibe_icf_http=>dispatch_http( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/tcode/*'.
      zcl_abap_vibe_icf_tcode=>dispatch_tcode( io_server = server iv_path = lv_path iv_method = lv_method ).
    ELSEIF lv_path CP '/tran/*'.
      zcl_abap_vibe_icf_tcode=>dispatch_tran( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/sm59/*'.
      " SM59 HTTP destinations (RFCTYPE='G') through the standard SRFC_DESTAPI.
      zcl_abap_vibe_icf_sm59=>dispatch_sm59( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/srfc/*'.
      " UCON RFC services (SRFC) through the public UCON RFC service API.
      zcl_abap_vibe_icf_srfc=>dispatch_srfc( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/oa2p/*'.
      " OAuth 2.0 client profiles (OA2P) through the Workbench persistence classes.
      zcl_abap_vibe_icf_oa2p=>dispatch_oa2p( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/ucon_http/*'.
      " UCON HTTP services (UCON_HTTP) through the public UCON HTTP service API.
      zcl_abap_vibe_icf_ucon_http=>dispatch_ucon_http( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/data/*'.
      " Read-only table data query (SE16N equivalent).
      TRY.
          zcl_abap_vibe_icf_data=>dispatch_data( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
        CATCH cx_root INTO DATA(lx_top_dispatch).
          " Convert any runtime exception in /data/* handlers into a structured
          " QUERY_FAILED response (instead of leaking 500 HTML).
          zcl_abap_vibe_icf_response=>respond_error( io_server = server
                                       iv_status = 500
                                       iv_reason = 'Internal Server Error'
                                       iv_code   = 'QUERY_FAILED'
                                       iv_msg    = |dispatch_data runtime error: { lx_top_dispatch->get_text( ) }| ).
      ENDTRY.
    ELSEIF lv_path CP '/run/*'.
      " F-16: execute an activated REPORT and capture its list output.
      TRY.
          zcl_abap_vibe_icf_run=>dispatch_run( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
        CATCH cx_root INTO DATA(lx_run_dispatch).
          zcl_abap_vibe_icf_response=>respond_error( io_server = server
                                       iv_status = 500
                                       iv_reason = 'Internal Server Error'
                                       iv_code   = 'REPORT_RUN_FAILED'
                                       iv_msg    = |dispatch_run runtime error: { lx_run_dispatch->get_text( ) }| ).
      ENDTRY.
    ELSEIF lv_path CP '/auth/auth/*'.
      " Authorization-object family: none of these types has an ADT resource on
      " the supported releases or an AFF handler, so each one is a hand-written
      " ICF route (abapGit handler ports); the shared helpers live in
      " zcl_abap_vibe_icf_auth_common.
      zcl_abap_vibe_icf_auth=>dispatch( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/auth/susc/*'.
      zcl_abap_vibe_icf_susc=>dispatch( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/auth/sucu/*'.
      zcl_abap_vibe_icf_sucu=>dispatch( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/auth/sush/*'.
      zcl_abap_vibe_icf_sush=>dispatch( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/auth/suso/*'.
      zcl_abap_vibe_icf_suso=>dispatch( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/mime/*'.
      zcl_abap_vibe_icf_mime=>dispatch_mime( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/jobd/*'.
      " Application job definitions (SM36) - no ADT resource for JOBD, so the
      " customizing object is served through the ICF service.
      zcl_abap_vibe_icf_jobd=>dispatch_jobd( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path CP '/xslt/*'.
      " Transformation (XSLT) programs: metadata + source in one route.
      zcl_abap_vibe_icf_xslt=>dispatch_xslt( io_server = server iv_path = lv_path iv_method = lv_method iv_body = lv_body ).
    ELSEIF lv_path = '/screen' OR lv_path CP '/screen/*'.
      " Dynpro screen detail (RPY_DYNPRO_READ): fields + flow logic.
      TRY.
          zcl_abap_vibe_icf_screen=>dispatch_screen( io_server = server iv_path = lv_path iv_method = lv_method ).
        CATCH cx_root INTO DATA(lx_screen_dispatch).
          zcl_abap_vibe_icf_response=>respond_error( io_server = server
                                       iv_status = 500
                                       iv_reason = 'Internal Server Error'
                                       iv_code   = 'SCREEN_READ_FAILED'
                                       iv_msg    = |dispatch_screen runtime error: { lx_screen_dispatch->get_text( ) }| ).
      ENDTRY.
    ELSEIF lv_path CP '/version-source*'.
      zcl_abap_vibe_icf_version=>dispatch_version_management( io_server = server iv_path = lv_path iv_method = lv_method ).
    ELSEIF lv_path CP '/whoami*'.
      " System-side identity of the authenticated session (works for basic auth
      " today and for any future SSO / ticket mechanism).
      zcl_abap_vibe_icf_response=>handle_whoami( io_server = server iv_method = lv_method ).
    ELSEIF lv_path CP '/_class-check*'.
      zcl_abap_vibe_icf_response=>handle_class_check( io_server = server ).
    ELSE.
      zcl_abap_vibe_icf_response=>respond_error( io_server = server
                                   iv_status = 404
                                   iv_reason = 'Not Found'
                                   iv_code = 'NOT_FOUND'
                                   iv_msg = |unknown path: /sap/abap_cli{ lv_path }| ).
    ENDIF.
  ENDMETHOD.
ENDCLASS.
