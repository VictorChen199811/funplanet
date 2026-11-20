import { useRef, useState } from 'react';
import styles from './AvatarFrames.module.css';

const BASE_PROMPT = `請製作一張用於會員排行榜整列背景的「透明排名條（姓名條）」。

主題與風格：【請填入，例如：冰藍色星際裝甲、金色冠軍榮耀、紫色電弧】
主要配色：【請填入】

構圖要求：
- 橫向畫布，比例 3:1，建議輸出 1200 × 400 px；排行榜、選手頁與稱號頁都以 3:1 完整顯示。
- 不同手機寬度會有些微裁切，主要裝飾保留一點安全邊距，不要依賴最邊緣的細節。
- 裝飾集中在上下邊緣，中央保留透明或低對比的乾淨區域，讓系統疊上的姓名、頭像、戰隊與分數清楚可讀。
- 使用真正的透明背景，不要畫白底、黑底、棋盤格或假透明背景。
- 只製作裝飾背景，不要畫任何姓名、文字、排名數字、分數、頭像、人物、浮水印或品牌標誌。
- 縮小成排行榜的一列時，輪廓仍清楚；不要過多細小裝飾或強光遮擋內容。

輸出要求：`;
const OUTPUT_PROMPTS = {
  static: `\n請提供一個透明 PNG 檔，檔案大小不超過 2MB。只要單一完整排名條，不要展示排版或多款拼圖。`,
  animated: `\n請提供一個透明背景、無限循環的動態 GIF，檔案大小不超過 2MB。
建議 16 幀，每幀 160 毫秒，約 2.56 秒無縫循環。
邊緣可有柔和流光，但排名條的位置與大小必須固定，中央內容區保持乾淨，每一幀的透明區域都要保留。
第一幀就要是完整、可獨立使用的排名條，不要從空白或全透明開始。
不要劇烈閃爍或讓整張排名條移位。請交付真正會動的 GIF，不要影片、分格圖或只有一幀的 GIF。
若無法直接輸出動態 GIF，請明確說明，並先提供同設計的透明 PNG。`,
};

export function RankingBarPrompt() {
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
      setStatus('已複製提示詞，貼到生成工具後修改【】中的主題與配色即可。');
    } catch {
      text.current?.focus();
      text.current?.select();
      setStatus('無法自動複製，已選取提示詞，請手動複製。');
    } finally {
      setCopying(false);
    }
  };
  return <details className={styles.promptGuide}>
    <summary>製作排名條提示詞（Prompt）</summary>
    <div className={styles.promptBody}>
      <p>排名條（姓名條）是個人排名整列的裝飾背景，姓名、頭像與分數由系統顯示，不需要畫進圖片。複製提示詞到生成工具，替換【】中的主題與配色，完成後再上傳。</p>
      <label className="field"><span className="field-label">想製作的排名條</span>
        <select className="select" value={format} disabled={copying} onChange={(event) => { setFormat(event.target.value as 'static' | 'animated'); setStatus(''); }}>
          <option value="static">靜態 PNG</option><option value="animated">動態 GIF</option>
        </select>
      </label>
      <label className="field"><span className="field-label">可複製的提示詞</span>
        <textarea ref={text} className={`input ${styles.promptText}`} readOnly rows={12} value={prompt} />
      </label>
      <div><button type="button" className="btn btn-outline" disabled={copying} onClick={() => void copy()}>{copying ? '複製中…' : '複製提示詞'}</button></div>
      <p role="status">{status}</p>
      <p className="field-hint">動態版本需要支援 GIF 輸出的工具；只支援圖片的工具可先製作 PNG。上傳前請確認透明背景與 2MB 大小限制。上傳 GIF 時，系統會自動產生減少動態效果時使用的靜態圖。</p>
    </div>
  </details>;
}
