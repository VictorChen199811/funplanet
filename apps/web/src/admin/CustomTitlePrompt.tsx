import { useRef, useState } from 'react';
import styles from './AvatarFrames.module.css';

const BASE_PROMPT = `請製作一枚可直接顯示在會員名字旁的「透明稱號」。

稱號文字：【請填入，例如：開幕紀念、星軌冠軍】
主題與風格：【請填入，例如：金色細冠、藍色星軌、紫色電弧】
主要配色：【請填入】

構圖要求：
- 橫向畫布，最終輸出 512 × 128 px，稱號完整置中，不裁切。
- 使用真正的透明背景，不要畫白底、黑底、棋盤格或假透明背景。
- 文字是稱號的一部分，請畫在圖裡，字要清楚、水平置中。
- 不要人名、頭像、浮水印或背景場景。
- 縮小到名字旁邊時，文字仍可辨認。

輸出要求：`;
const OUTPUT_PROMPTS = {
  static: `\n請提供一個透明 PNG 檔，檔案大小不超過 2MB。只要單一完整稱號，不要展示排版或多款拼圖。`,
  animated: `\n請提供一個透明背景、無限循環的動態 GIF，檔案大小不超過 2MB。
建議 16 幀，每幀 160 毫秒，約 2.56 秒無縫循環。
可以有柔和流光，但稱號的位置、大小與文字必須固定，每一幀的背景都要透明。
第一幀就要是完整、可獨立使用的稱號，不要從空白開始。
不要劇烈閃爍或讓整枚稱號移位。請交付真正會動的 GIF，不要影片、分格圖或只有一幀的 GIF。
若無法直接輸出動態 GIF，請明確說明，並先提供同設計的透明 PNG。`,
};

export function CustomTitlePrompt() {
  const [format, setFormat] = useState<'static' | 'animated'>('static');
  const [status, setStatus] = useState('');
  const [copying, setCopying] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const prompt = BASE_PROMPT + OUTPUT_PROMPTS[format];
  const copy = async () => {
    setCopying(true);
    setStatus('');
    try {
      await navigator.clipboard.writeText(prompt);
      setStatus('已複製提示詞，貼到生成工具後修改【】中的文字、主題與配色即可。');
    } catch {
      text.current?.focus();
      text.current?.select();
      setStatus('無法自動複製，已選取提示詞，請手動複製。');
    } finally {
      setCopying(false);
    }
  };
  return <details className={styles.promptGuide}>
    <summary>製作稱號提示詞（Prompt）</summary>
    <div className={styles.promptBody}>
      <p>稱號整張由圖片呈現，文字也要畫在圖裡。複製提示詞到生成工具，替換【】中的文字、主題與配色，完成後再上傳。</p>
      <label className="field"><span className="field-label">想製作的稱號</span>
        <select className="select" value={format} disabled={copying} onChange={(event) => { setFormat(event.target.value as 'static' | 'animated'); setStatus(''); }}>
          <option value="static">靜態 PNG</option><option value="animated">動態 GIF</option>
        </select>
      </label>
      <label className="field"><span className="field-label">可複製的提示詞</span>
        <textarea ref={text} className={`input ${styles.promptText}`} readOnly rows={12} value={prompt} />
      </label>
      <div><button type="button" className="btn btn-outline" disabled={copying} onClick={() => void copy()}>{copying ? '複製中…' : '複製提示詞'}</button></div>
      <p role="status">{status}</p>
      <p className="field-hint">上傳 GIF 時，系統會自動產生減少動態效果時使用的靜態圖。</p>
    </div>
  </details>;
}
