import { useRef, useState } from 'react';
import styles from './AvatarFrames.module.css';

const BASE_PROMPT = `請製作一個可直接疊在會員頭像上的「透明頭像框」。

主題與風格：【請填入，例如：冰藍色星際裝甲、金色冠軍榮耀、可愛貓咪】
主要配色：【請填入】

構圖要求：
- 正方形畫布，最終輸出 256 × 256 px，圓形框置中，完整呈現，不裁切。
- 中央直徑約占畫布 72% 的圓形區域必須完全透明，用來顯示會員頭像。
- 裝飾集中在外圈；框外也必須透明，邊緣留少量空間，避免光暈被裁掉。
- 使用真正的透明背景，不要畫白底、黑底、棋盤格或假透明背景。
- 不要人物、臉孔、頭像範例、文字、浮水印、品牌標誌或背景場景。
- 縮小到 44–96 px 顯示時，輪廓仍清楚；不要過多細小裝飾。

輸出要求：`;
const OUTPUT_PROMPTS = {
  static: `\n請提供一個透明 PNG 檔，檔案大小不超過 2MB。只要單一完整頭像框，不要展示排版或多款拼圖。`,
  animated: `\n請提供一個透明背景、無限循環的動態 GIF，檔案大小不超過 2MB。
建議 16 幀，每幀 160 毫秒，約 2.56 秒無縫循環。
外圈可有柔和流光或晶石閃爍，但框的位置、大小與中央透明開口必須固定；每一幀的中央與框外都要透明。
第一幀就要是完整、可獨立使用的框，不要從空白或全透明開始。
不要劇烈閃爍、移動整個框或遮擋中央頭像。請交付真正會動的 GIF，不要影片、分格圖或只有一幀的 GIF。
若無法直接輸出動態 GIF，請明確說明，並先提供同設計的透明 PNG，供後續動畫製作使用。`,
};

export function AvatarFramePrompt() {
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
      setStatus('已複製提示詞，貼到生成工具後修改【主題與風格】及【主要配色】即可。');
    } catch {
      text.current?.focus();
      text.current?.select();
      setStatus('無法自動複製，已選取提示詞，請手動複製。');
    } finally {
      setCopying(false);
    }
  };
  return <details className={styles.promptGuide}>
    <summary>製作頭像框提示詞（Prompt）</summary>
    <div className={styles.promptBody}>
      <p>複製提示詞到圖片或動畫生成工具，替換【】中的主題與配色。完成後回到這裡上傳檔案。</p>
      <label className="field"><span className="field-label">想製作的頭像框</span>
        <select className="select" value={format} disabled={copying} onChange={(event) => { setFormat(event.target.value as 'static' | 'animated'); setStatus(''); }}>
          <option value="static">靜態 PNG</option><option value="animated">動態 GIF</option>
        </select>
      </label>
      <label className="field"><span className="field-label">可複製的提示詞</span>
        <textarea ref={text} className={`input ${styles.promptText}`} readOnly rows={12} value={prompt} />
      </label>
      <div><button type="button" className="btn btn-outline" disabled={copying} onClick={() => void copy()}>{copying ? '複製中…' : '複製提示詞'}</button></div>
      <p role="status">{status}</p>
      <p className="field-hint">動態版本需要支援 GIF 輸出的工具；只支援圖片的工具可先製作 PNG，再用動畫工具轉製。生成後請確認透明背景與檔案大小。上傳 GIF 時，系統會自動產生靜態備用圖，不用另外準備。</p>
    </div>
  </details>;
}
