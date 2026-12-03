import styles from './Legal.module.css';
import { PassHero, passLead, passTheme } from '../components/PlayerPass';

function WriteMochi({ children }: { children: string }) {
  return <a href="mailto:lujiang.scout@gmail.com">{children}</a>;
}

export function PrivacyPage() {
  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero eyebrow="FUNPLANET · 隱私權" word="Privacy" punch="Data." title="隱私權" />
      <p className={passLead}>這裡說明這個網站會留下哪些資料，以及這些資料出現在哪裡。</p>

      <div className={styles.prose}>
        <section className="section">
          <h2 className="section-title">公開的</h2>
          <p>選手名稱、戰隊、賽程、比分和名次會出現在賽事頁與排名。頭像會顯示在排名上；自我介紹和 Instagram 只顯示在選手簡介頁，不想公開就留空。電子郵件不會放上這些頁面。</p>
        </section>

        <section className="section">
          <h2 className="section-title">登入</h2>
          <p>用 Google 登入時，會留下電子郵件、Google 頭像，以及用來辨識這個 Google 帳號的編號。登入狀態保存在瀏覽器裡，選手登入大約保留 30 天。在「我的」登出會清掉這次登入。</p>
        </section>

        <section className="section">
          <h2 className="section-title">通知</h2>
          <p>若你在右上角的通知鈴鐺裡開啟通知，會留下這台裝置的推播資料，用來在候補轉正取、開始對戰或賽事取消時通知你。關掉通知就會刪掉。</p>
        </section>

        <section className="section">
          <h2 className="section-title">網站分析</h2>
          <p>這個網站用 Google Analytics 了解頁面的使用情況。Google 會在瀏覽器存放 Cookie，並收到瀏覽的頁面、操作、裝置與大致地區等資料。工作人員後台不追蹤。</p>
        </section>

        <section className="section">
          <h2 className="section-title">修改與刪除</h2>
          <p>選手名稱、頭像、自我介紹和 Instagram 可以在「我的」修改。戰隊可以在「我的」申請加入或退出，加入要隊長核准。這個網站沒有自行刪除帳號的按鈕。要刪除帳號，<WriteMochi>寫信給麻糬</WriteMochi>。</p>
        </section>
      </div>
    </div>
  );
}

export function TermsPage() {
  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero eyebrow="FUNPLANET · 使用條款" word="Terms of" punch="Use." title="使用條款" />
      <p className={passLead}>這個網站給 FUNPLANET的選手報名、看賽程與積分。</p>

      <div className={styles.prose}>
        <section className="section">
          <h2 className="section-title">報名</h2>
          <p>用自己的選手名稱報名。這個名稱會出現在名單、賽程與排名上。</p>
        </section>

        <section className="section">
          <h2 className="section-title">費用</h2>
          <p>報名費在現場付。這個網站不收款，也不保存付款資料。</p>
        </section>

        <section className="section">
          <h2 className="section-title">比賽結果</h2>
          <p>賽程、比分與名次以現場裁判和工作人員登錄的結果為準。</p>
        </section>

        <section className="section">
          <h2 className="section-title">帳號</h2>
          <p>請用自己的帳號參賽。登出在「我的」。帳號或規則有問題，<WriteMochi>寫信給麻糬</WriteMochi>。</p>
        </section>
      </div>
    </div>
  );
}
