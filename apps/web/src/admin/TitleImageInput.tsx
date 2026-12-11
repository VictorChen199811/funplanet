import { useEffect, useState } from 'react';
import styles from './CustomTitles.module.css';
import { RankingBarPreview } from './RankingBarPreview';

interface Crop { left: number; top: number; width: number; height: number }
export interface TitleImageSelection { file: File; crop: Crop | null }
interface Source { url: string; width: number; height: number }

export function appendTitleImage(body: FormData, selection: TitleImageSelection | null) {
  if (!selection) throw new Error('請選擇圖片並完成裁切');
  body.append('image', selection.file);
  if (selection.crop) body.append('crop', JSON.stringify(selection.crop));
}

export function TitleImageInput({ onChange, kind = 'title' }: { onChange: (selection: TitleImageSelection | null) => void; kind?: 'title' | 'bar' }) {
  const label = kind === 'bar' ? '背景版' : '稱號';
  const minWidth = kind === 'bar' ? 240 : 96;
  const minHeight = kind === 'bar' ? 40 : 24;
  const maxWidth = kind === 'bar' ? 2400 : 2048;
  const maxHeight = kind === 'bar' ? 480 : 512;
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    onChange(null);
    setSource(null);
    setCrop(null);
    setError('');
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { setError('圖片不可超過 2MB'); return; }
    const url = URL.createObjectURL(file);
    let active = true;
    const image = new Image();
    image.onload = () => {
      if (!active) return;
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (width < minWidth || height < minHeight) { setError(`圖片至少需要寬 ${minWidth}、高 ${minHeight} 像素`); return; }
      setSource({ url, width, height });
      const needsCrop = width <= height || width > maxWidth || height > maxHeight;
      const w = Math.min(width, maxWidth);
      const h = Math.min(height, maxHeight, Math.floor(w / 2));
      const initial = needsCrop ? { left: Math.floor((width - w) / 2), top: Math.floor((height - h) / 2), width: w, height: h } : null;
      setCrop(initial);
      onChange({ file, crop: initial });
    };
    image.onerror = () => { if (active) setError('無法讀取圖片，請選擇 PNG、WebP 或 GIF'); };
    image.src = url;
    return () => { active = false; URL.revokeObjectURL(url); };
  }, [file, onChange, minWidth, minHeight, maxWidth, maxHeight]);

  function update(next: Crop | null) {
    setCrop(next);
    if (file) onChange({ file, crop: next });
  }
  function change(key: keyof Crop, value: number) {
    if (!crop || !source) return;
    const next = { ...crop, [key]: value };
    next.height = Math.min(next.height, next.width - 1);
    next.left = Math.min(next.left, source.width - next.width);
    next.top = Math.min(next.top, source.height - next.height);
    update(next);
  }
  const view = source && (crop ?? { left: 0, top: 0, width: source.width, height: source.height });
  const scale = view ? Math.min(48 / view.height, 280 / view.width) : 1;
  return <div className={styles.imageInput}>
    <label className="field"><span className="field-label">{label}圖片</span>
      <input type="file" accept="image/png,image/webp,image/gif" onChange={(event) => {
        onChange(null);
        setFile(event.target.files?.[0] ?? null);
      }} />
    </label>
    <p className="field-hint">PNG、WebP 或 GIF，最多 2MB。非橫向或超過尺寸限制的圖片會開啟裁切；GIF 裁切後仍保留動畫。</p>
    {error && <p role="alert">{error}</p>}
    {file && !source && !error && <p role="status">讀取圖片中…</p>}
    {kind === 'bar' && !source && <RankingBarPreview />}
    {source && view && <>
      {crop ? <>
        <p>調整裁切範圍，保留區域需寬於高度。請觀看完整動畫，避免裁掉特效。</p>
        <div className={styles.cropCanvas} style={{ aspectRatio: `${source.width} / ${source.height}`, width: `min(100%, ${Math.min(360, 420 * source.width / source.height)}px)` }}>
          <img src={source.url} alt={`${label}原圖與裁切範圍`} />
          <div className={styles.cropWindow} style={{ left: `${crop.left / source.width * 100}%`, top: `${crop.top / source.height * 100}%`, width: `${crop.width / source.width * 100}%`, height: `${crop.height / source.height * 100}%` }} />
        </div>
        <div className={styles.cropControls}>
          {([
            ['width', '裁切寬度', minWidth, Math.min(source.width, maxWidth)],
            ['height', '裁切高度', minHeight, Math.min(source.height, maxHeight, crop.width - 1)],
            ['left', '水平位置', 0, source.width - crop.width],
            ['top', '垂直位置', 0, source.height - crop.height],
          ] as const).map(([key, label, min, max]) => <label key={key} className="field">
            <span className="field-label">{label}：{crop[key]} px</span>
            <input type="range" min={min} max={max} step={1} value={crop[key]} disabled={min === max} onChange={(event) => change(key, Number(event.target.value))} />
          </label>)}
        </div>
        {source.width > source.height && source.width <= maxWidth && source.height <= maxHeight && <button type="button" className="btn btn-outline" onClick={() => update(null)}>使用完整原圖</button>}
      </> : <button type="button" className="btn btn-outline" onClick={() => update({ left: 0, top: 0, width: source.width, height: source.height })}>裁切圖片</button>}
      <div className={styles.preview}>
        <p className="field-hint">上傳預覽 · {view.width} × {view.height}</p>
        {kind === 'bar' ? <RankingBarPreview src={source.url} source={source} view={view} /> : <div className={styles.sample}>星際選手
          <span className={styles.cropPreview} style={{ width: view.width * scale, height: view.height * scale }}>
            <img src={source.url} alt={`裁切後${label}預覽`} style={{ width: source.width * scale, height: source.height * scale, left: -view.left * scale, top: -view.top * scale }} />
          </span>
        </div>}
        {kind === 'bar' && <p className="field-hint">背景版等比例完整顯示，左右可留白；名字、頭像與分數顯示在圖片上方。</p>}
      </div>
    </>}
  </div>;
}
