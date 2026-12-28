import { describe, expect, it } from 'vitest';
import { atcHtmlToText } from '../../src/abap_cli/flows/core/atc.js';

describe('atcHtmlToText', () => {
  it('keeps headings, lists and paragraph text from the real ADT fragment shape', () => {
    const html = [
      '<h3>Appl. Comp. Check / Check Class / Message Code</h3>',
      '<p>BC-ABA-LA / CL_CI_TEST_NO_ORDER_BY / AMB_SINGLE<br> </p>',
      "<h2>Details of Analysis<a href='adt://S4H/sap/bc/adt/oo/classes/zcl_x'></h2><p></a></p>",
      '<ul><li>Finding can be suppressed with pseudo comment &quot;#EC CI_NOORDER&quot;</li></ul>',
      '<p><STRONG>What you can do:</STRONG></p>',
      '<ul><li>Add an <CODE>ORDER BY</CODE> clause</li><li>Second &amp; last</li></ul>',
    ].join('');
    expect(atcHtmlToText(html)).toBe(
      [
        '### Appl. Comp. Check / Check Class / Message Code',
        '',
        'BC-ABA-LA / CL_CI_TEST_NO_ORDER_BY / AMB_SINGLE',
        '',
        '## Details of Analysis',
        '',
        '- Finding can be suppressed with pseudo comment "#EC CI_NOORDER"',
        '',
        'What you can do:',
        '- Add an ORDER BY clause',
        '- Second & last',
      ].join('\n'),
    );
  });

  it('decodes named, decimal and hex entities', () => {
    expect(atcHtmlToText('<p>A&nbsp;B &lt;tag&gt; &#65;&#x42; &apos;q&apos;</p>')).toBe(
      "A B <tag> AB 'q'",
    );
  });

  it('separates block elements and drops scripts, styles and comments', () => {
    const html = '<div>one</div><div>two<br>three</div><script>bad()</script><style>x{}</style><!-- note --><p>four</p>';
    expect(atcHtmlToText(html)).toBe('one\n\ntwo\nthree\n\nfour');
  });

  it('returns an empty string for empty input', () => {
    expect(atcHtmlToText('')).toBe('');
  });
});
