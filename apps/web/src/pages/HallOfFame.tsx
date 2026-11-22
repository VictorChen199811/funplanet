import { Link } from 'react-router';

/** 名人堂：內容尚未確定，先放即將推出的說明 */
export function HallOfFamePage() {
  return (
    <div className="page">
      <h1 className="page-title">名人堂</h1>
      <p className="page-lede">名人堂即將推出，敬請期待。</p>
      <Link className="btn btn-outline" to="/rankings">
        回到排名
      </Link>
    </div>
  );
}
