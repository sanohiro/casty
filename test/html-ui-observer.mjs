import { HtmlChrome } from '../lib/html-chrome.js';

// A fake terminal cannot OCR a PNG. Report the exact committed HTML to the
// test runner alongside graphic protocol output, without changing production.
export function observeHtmlChrome() {
  const paint = HtmlChrome.prototype.paint;
  HtmlChrome.prototype.paint = async function(...args) {
    await paint.apply(this,args);
    if (!this.lastHtml || this.lastHtml === this.lastObserved) return;
    this.lastObserved = this.lastHtml;
    const body = this.lastHtml.slice(this.lastHtml.indexOf('<body'));
    const unescape = s => s.replace(/&(?:amp|lt|gt|quot|#39);/g, ch =>
      ({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"}[ch]));
    const text=unescape(body.replace(/<[^>]*>/g,''));
    // Keep markup for icon checks; all observations are from the committed HTML.
    process.stdout.write('\nTEST_HTML_CHROME '+text+'\n'+[...body.matchAll(/data-icon-id="\d+" data-rgba="[A-Za-z0-9+/=]+"/g)].map(m=>m[0]).join(' ')+'\n');
  };
}
