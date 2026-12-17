/**
 * TLS SNI must never carry an IP literal (RFC 6066): Node 22 only warned
 * (DEP0123) but Node 24/26 reject `options.servername` as an IP, which broke
 * `abap profile test` against SAP systems configured with an IP URL.
 */
import { describe, expect, it } from 'vitest';
import { tlsServernameForHost } from '../../src/abap_cli/clients/probe.js';

describe('tlsServernameForHost', () => {
  it('omits SNI for IPv4 hosts', () => {
    expect(tlsServernameForHost('8.134.214.7')).toBeUndefined();
    expect(tlsServernameForHost('127.0.0.1')).toBeUndefined();
  });

  it('omits SNI for IPv6 hosts (with or without URL brackets)', () => {
    expect(tlsServernameForHost('::1')).toBeUndefined();
    expect(tlsServernameForHost('[::1]')).toBeUndefined();
    expect(tlsServernameForHost('2001:db8::10')).toBeUndefined();
  });

  it('keeps the hostname for DNS names', () => {
    expect(tlsServernameForHost('sap.example.com')).toBe('sap.example.com');
    expect(tlsServernameForHost('vhcala4hci')).toBe('vhcala4hci');
  });
});
