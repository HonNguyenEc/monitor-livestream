import { pairPageHtml } from './pair-page-html';

const NONCE = 'bm9uY2U=';

function scripts(html: string): string[] {
  return [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
}

describe('pairPageHtml', () => {
  it('asks the operator in Vietnamese and posts the token only to the origin', () => {
    const html = pairPageHtml('http://localhost:3004', 'tok', NONCE);

    expect(html).toContain(
      'Cho phép <strong>http://localhost:3004</strong> điều khiển Monitor Livestream trên máy này?',
    );
    expect(html).toContain('>Cho phép</button>');
    expect(html).toContain('>Từ chối</button>');
    expect(html).toContain(`<script nonce="${NONCE}">`);
    expect(html).toContain(`<style nonce="${NONCE}">`);
    expect(scripts(html)[0]).toContain(
      'window.opener?.postMessage({ type: "monitor-livestream-token", token }, origin);',
    );
  });

  it('escapes the origin in the page text', () => {
    const html = pairPageHtml(`http://a<b>"c'&d`, 'tok', NONCE);

    expect(html).toContain('<strong>http://a&lt;b&gt;&quot;c&#39;&amp;d</strong>');
    expect(html).not.toContain('a<b>');
  });

  it('keeps a token or origin that holds markup inside one script literal', () => {
    const token = '</script><script>alert(1)</script><!--\u2028';
    const origin = 'http://x</script>';
    const html = pairPageHtml(origin, token, NONCE);

    const [script] = scripts(html);
    expect(scripts(html)).toHaveLength(1);
    expect(html).not.toContain('</script><script>');
    expect(script).not.toContain('\u2028');
    const read = new Function(`${script.split('if (!window.opener)')[0]}; return [origin, token];`);
    expect(read()).toEqual([origin, token]);
  });
});
