import { Button, Card, cx } from '../../ui/primitives.jsx';
import Icon from '../../ui/Icon.jsx';
import { num, pct, yen, yenShort } from '../../lib/format.js';
import { GoalHeading, GoalMini, GoalRow } from './parts.jsx';

const people = (v) => `${num(v)}名`;

/** 店舗 1つの目標。いちばん見る施術消化売上を大きく、ほかは 2列で小さく */
function StoreGoalCard({ item, timing, progress, quarter, ready, onEdit }) {
  const { store, goal, actual, canEdit, extra } = item;
  const minis = goal ? [
    goal.depositSales ? <GoalMini key="d" label="入金売上" actual={actual.depositSales} target={goal.depositSales} format={yenShort} progress={progress} timing={timing} /> : null,
    goal.newVisits ? <GoalMini key="n" label="新規来店（3経路）" actual={actual.newVisits} target={goal.newVisits} format={people} progress={progress} timing={timing} /> : null,
    goal.contractRatePct ? (
      <GoalMini key="c" label={`契約率（3経路${quarter ? '・通算' : ''}）`} kind="level" actual={actual.contractRatePct} target={goal.contractRatePct}
        format={(v) => pct(v)} gapLabel={(g) => `${num(g, 1)}pt`} progress={progress} timing={timing} />
    ) : null,
    goal.memberCount ? (
      <GoalMini key="m" label={quarter ? '会員数（期末）' : '会員数'} kind="level" actual={actual.memberCount} target={goal.memberCount} format={people} gapLabel={people} progress={progress} timing={timing} />
    ) : null,
  ].filter(Boolean) : [];
  const editButton = canEdit ? (
    <Button size="sm" variant={goal ? 'secondary' : 'subtle'} icon={goal ? 'pencil' : 'plus'} disabled={!ready} onClick={() => onEdit(store)} aria-label={`${store.name}の目標を${goal ? '編集' : '設定'}`}>{goal ? '編集' : '目標を設定'}</Button>
  ) : null;
  // 未設定の店舗は 1行で（決めた店舗の数字を見やすく）
  if (!goal) {
    return (
      <Card pad={false} className="self-start" bodyClassName="px-4 py-3 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink"><Icon name="store" size={17} className="text-muted" /><span className="truncate">{store.name}</span></h3>
            <p className="mt-0.5 text-xs text-muted">
              {timing !== 'future' && actual.consumedSales ? <span className="num">施術消化売上 {yen(actual.consumedSales)}</span> : null}
              {canEdit ? null : <span className="block">目標は店長・マネージャー・オーナーが設定します</span>}
            </p>
          </div>
          {editButton || <span className="shrink-0 text-xs text-muted">未設定</span>}
        </div>
        {extra}
      </Card>
    );
  }
  return (
    <Card title={store.name} icon="store" actions={editButton}>
      {goal.consumedSales || !minis.length ? (
        <GoalRow label={`施術消化売上${quarter ? '（3ヶ月の合計）' : ''}`} actual={actual.consumedSales} target={goal.consumedSales} format={yen} progress={progress} timing={timing} perDayUnit={yen} />
      ) : null}
      {minis.length ? <div className={cx('grid grid-cols-2 gap-x-4 gap-y-3', goal.consumedSales ? 'mt-3 border-t border-line pt-3' : '')}>{minis}</div> : null}
      {goal.memo ? <p className="mt-3 text-xs leading-relaxed text-ink-2"><Icon name="sticky-note" size={13} className="mr-1 inline text-muted" />{goal.memo}</p> : null}
      {extra}
    </Card>
  );
}

/**
 * 店舗の目標の一覧（単月・3ヶ月で共通）。2店舗以上で目標が決まっていれば、いちばん上に合計を出す
 * @param {Array<{ store:{storeId:string,name:string}, goal:Object|null, actual:{ consumedSales:number, depositSales:number, newVisits:number, contractRatePct:number|null, memberCount:number|null }, canEdit:boolean, extra?:React.ReactNode }>} items
 */
export default function StoreGoals({ title, items, timing, progress, quarter = false, ready, onEdit, actions }) {
  const set = items.filter((x) => x.goal);
  const sum = (key) => {
    const list = set.filter((x) => x.goal[key]);
    return list.length ? { count: list.length, target: list.reduce((a, x) => a + x.goal[key], 0), actual: list.reduce((a, x) => a + (x.actual[key] || 0), 0) } : null;
  };
  const totals = set.length > 1 ? [
    { key: 'consumedSales', label: '施術消化売上', format: yen },
    { key: 'depositSales', label: '入金売上', format: yen },
    { key: 'newVisits', label: '新規来店（3経路）', format: people },
  ].map((f) => ({ ...f, ...sum(f.key) })).filter((f) => f.target) : [];
  return (
    <section aria-label={title} className="mb-6">
      <GoalHeading icon="store" title={title} count={items.length > 1 ? `${set.length} / ${items.length}店舗 設定済み` : null}>{actions}</GoalHeading>
      {totals.length ? (
        <Card className="mb-3" title="店舗の合計" icon="sigma" subtitle={set.length < items.length ? `目標を決めた ${set.length}店舗の合計です` : null}>
          <div className={cx('grid gap-x-8 gap-y-4', totals.length === 3 ? 'lg:grid-cols-3' : totals.length === 2 ? 'lg:grid-cols-2' : '')}>
            {totals.map((f) => (
              <div key={f.key} className="min-w-0">
                <GoalRow label={f.count < set.length ? `${f.label}（${f.count}店舗）` : f.label} actual={f.actual} target={f.target} format={f.format} progress={progress} timing={timing} perDayUnit={f.format} />
              </div>
            ))}
          </div>
        </Card>
      ) : null}
      <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {items.map((x) => <StoreGoalCard key={x.store.storeId} item={x} timing={timing} progress={progress} quarter={quarter} ready={ready} onEdit={onEdit} />)}
      </div>
    </section>
  );
}
