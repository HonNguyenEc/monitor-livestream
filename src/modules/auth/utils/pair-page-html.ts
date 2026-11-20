import { PAIR_MESSAGE_TYPE } from '../constants/auth.constants';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

// JSON alone can still close the script element (`</script>`) or open a comment (`<!--`), and
// U+2028/U+2029 end a line in older engines; escaping them keeps the literal inside the script.
function scriptLiteral(value: string): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

export function pairPageHtml(origin: string, token: string, nonce: string): string {
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ghép nối Monitor Livestream</title>
<style nonce="${nonce}">
body { font-family: system-ui, sans-serif; max-width: 32rem; margin: 15vh auto; padding: 0 1rem; line-height: 1.5; }
button { font: inherit; padding: 0.5rem 1.25rem; margin-right: 0.5rem; cursor: pointer; }
</style>
</head>
<body>
<main>
<h1>Monitor Livestream</h1>
<div id="ask">
<p>Cho phép <strong>${escapeHtml(origin)}</strong> điều khiển Monitor Livestream trên máy này?</p>
<button id="allow" type="button">Cho phép</button>
<button id="deny" type="button">Từ chối</button>
</div>
<p id="no-opener" hidden>Hãy mở trang này bằng nút ghép nối trong trang quản trị.</p>
</main>
<script nonce="${nonce}">
const origin = ${scriptLiteral(origin)};
const token = ${scriptLiteral(token)};
if (!window.opener) {
  document.getElementById('ask').hidden = true;
  document.getElementById('no-opener').hidden = false;
}
document.getElementById('allow').addEventListener('click', () => {
  window.opener?.postMessage({ type: ${scriptLiteral(PAIR_MESSAGE_TYPE)}, token }, origin);
  window.close();
});
document.getElementById('deny').addEventListener('click', () => window.close());
</script>
</body>
</html>
`;
}
