import { Link } from 'react-router-dom';
import { previewFeaturesEnabled } from '../../shared/config/features';
import { Header } from './shared';

export default function RecordArchive() {
  const row = 'flex min-h-14 items-center justify-between px-4 py-3';

  return (
    <main className="riku-page">
      <Header title="기록소" />
      <section className="m-4 divide-y divide-kuLightGray rounded-lg border border-kuLightGray">
        <Link className={row} to="/record/gps">GPS 러닝</Link>
        <Link className={row} to="/record">기록증 만들기</Link>
        {previewFeaturesEnabled && <Link className={row} to="/record/saved">내 기록</Link>}
        <Link className={row} to="/my-achievements">배지 관리</Link>
      </section>
    </main>
  );
}
