import { ArrowRight, BookOpen, Plus, ShieldCheck, Sparkles, Sprout } from 'lucide-react';
import type { Role } from '../../shared/types';
import { SPECIES, SPECIES_ORDER, type SpeciesId } from '../../shared/species';
import { useBootstrap, useDocumentTitle } from '../data';
import { useUi } from '../ui-context';
import { roleOrder } from '../lib/agents';
import { splitLines } from '../lib/format';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { Prose } from '../components/Prose';
import { GroupTabs } from '../components/GroupTabs';

const HERO_CRITTERS: Array<{ species: SpeciesId; size: number; className: string }> = [
  { species: 'goose', size: 76, className: 'cluster-goose' },
  { species: 'bowerbird', size: 100, className: 'cluster-bowerbird' },
  { species: 'beaver', size: 126, className: 'cluster-beaver' },
  { species: 'woodpecker', size: 88, className: 'cluster-woodpecker' },
  { species: 'owl', size: 110, className: 'cluster-owl' },
  { species: 'crow', size: 78, className: 'cluster-crow' },
  { species: 'bee', size: 84, className: 'cluster-bee' },
  { species: 'squirrel', size: 86, className: 'cluster-squirrel' },
];

function RoleCard({ role, index }: { role: Role; index: number }) {
  const { openDialog } = useUi();
  const species = SPECIES[role.species];
  const deliverables = splitLines(role.deliverables);
  const boundaries = splitLines(role.boundaries);
  return (
    <article
      className="role-card reveal"
      style={{ '--role-accent': species.accent, '--role-soft': species.soft, '--role-index': index } as React.CSSProperties}
    >
      <div className="role-card-art">
        <span className="role-note-index">FIELD NOTE · {String(index + 1).padStart(2, '0')}</span>
        <svg className="role-art-lines" viewBox="0 0 320 380" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="1.1">
            <path d="M-20 335 C53 283 92 218 111 141 C128 72 156 23 209 -20" />
            <path d="M55 282 C36 270 31 252 39 234 C56 244 64 264 55 282Z" />
            <path d="M83 229 C103 226 120 213 127 192 C108 192 89 207 83 229Z" />
            <path d="M118 158 C101 146 96 128 104 110 C120 123 126 141 118 158Z" />
            <path d="M146 96 C163 86 174 70 174 52 C158 60 148 77 146 96Z" />
            <path d="M72 377 C105 360 148 359 191 375" />
            <circle cx="255" cy="71" r="30" />
            <circle cx="255" cy="71" r="40" strokeDasharray="2 7" />
            <path d="M244 80 Q255 60 268 80" />
          </g>
        </svg>
        <div className="role-portrait-wrap">
          <AnimalPortrait species={role.species} size={178} decorative />
        </div>
        <div className="role-art-caption">
          <span className="role-callname">{species.callName}</span>
          <span className="role-latin">{species.latin}</span>
        </div>
      </div>
      <div className="role-card-body">
        <div className="role-card-heading">
          <div>
            <div className="eyebrow">{role.isBuiltin ? '林地原住民 · 基础岗位' : '自定义岗位'}</div>
            <h2 className="role-title">
              {species.callName}
              <span> · {role.title}</span>
            </h2>
          </div>
          <span className="role-stamp" aria-hidden="true">
            {role.isBuiltin ? '林地编制' : '特设岗位'}
          </span>
        </div>
        <p className="role-tagline">“{role.tagline}”</p>
        <p className="role-mission">{role.mission}</p>
        <div className="role-lists">
          <div>
            <h3><Sprout size={15} strokeWidth={1.8} /> 它会带来</h3>
            <ul className="leaf-list">
              {deliverables.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
          <div>
            <h3><ShieldCheck size={15} strokeWidth={1.8} /> 它不会</h3>
            <ul className="dash-list">
              {boundaries.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
        </div>
        <details className="role-manual">
          <summary><BookOpen size={14} strokeWidth={1.8} /> 翻到工作手册 · 交给 {species.callName} 的完整说明</summary>
          <div className="role-manual-body"><Prose text={role.prompt} /></div>
        </details>
        <div className="role-card-actions">
          <button type="button" className="btn btn-primary btn-inline" onClick={() => openDialog({ type: 'hire', roleId: role.id })}>
            招募一位{species.callName} <ArrowRight size={15} />
          </button>
          <button type="button" className="text-button" onClick={() => openDialog({ type: 'edit-role', roleId: role.id })}>
            编辑岗位
          </button>
        </div>
      </div>
    </article>
  );
}

export default function RoleGuide() {
  useDocumentTitle('角色图鉴');
  const bootstrap = useBootstrap();
  const { openDialog } = useUi();

  if (bootstrap.isLoading) {
    return (
      <div className="page roles-page" aria-busy="true">
        <div className="skeleton skeleton-title w-60" />
        <div className="skeleton skeleton-line w-45" />
        <div className="role-skeleton-grid">
          {[0, 1, 2, 3].map((i) => <div className="skeleton skeleton-role" key={i} />)}
        </div>
      </div>
    );
  }
  if (bootstrap.isError || !bootstrap.data) {
    return (
      <div className="page error-page">
        <h1>图鉴暂时翻不开。</h1>
        <p>确认本地服务正在运行，然后刷新页面。</p>
      </div>
    );
  }
  const roles = [...bootstrap.data.roles].sort((a, b) => {
    if (a.isBuiltin !== b.isBuiltin) return a.isBuiltin ? -1 : 1;
    return roleOrder(a) - roleOrder(b) || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
  const customCount = roles.filter((r) => !r.isBuiltin).length;

  return (
    <div className="page roles-page">
      <GroupTabs />
      <header className="roles-hero">
        <div className="roles-hero-copy reveal">
          <div className="eyebrow">FIELD GUIDE · 林地岗位图鉴</div>
          <h1 className="page-title roles-title">
            十二种天性，<br />
            <em>一片林地。</em>
          </h1>
          <p className="page-lede">
            每种动物代表一种看世界和交付的方式。选一位同事，就是选择它的天性；岗位说明可以改，直到它真正像你团队里的那个人。
          </p>
          <div className="button-row">
            <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'new-role' })}>
              <Plus size={17} /> 创造一个自定义岗位
            </button>
            <span className="roles-count-note">
              <Sparkles size={14} /> 目前有 {roles.length} 张岗位卡{customCount ? `，其中 ${customCount} 张是你写的` : ''}
            </span>
          </div>
        </div>
        <div className="roles-hero-art reveal reveal-delay-1" aria-hidden="true">
          <span className="cluster-caption">THE GATHERING</span>
          <span className="cluster-ring ring-one" />
          <span className="cluster-ring ring-two" />
          {HERO_CRITTERS.map((critter) => (
            <span
              key={critter.species}
              className={`cluster-critter ${critter.className}`}
              style={{ '--role-accent': SPECIES[critter.species].accent, '--role-soft': SPECIES[critter.species].soft } as React.CSSProperties}
            >
              <AnimalPortrait species={critter.species} size={critter.size} decorative />
            </span>
          ))}
          <span className="cluster-leaf leaf-a">叶</span>
          <span className="cluster-leaf leaf-b">脉</span>
        </div>
      </header>

      <section className="guide-principle reveal reveal-delay-1">
        <span className="guide-principle-mark">读法</span>
        <p>
          <strong>物种 = 角色，名字 = 同事。</strong>
          岗位卡上的“它会带来”和“它不会”，会随角色说明一起写进交给 Agent 的委托书。专长用标签，级别用徽章，模型可以随时更换——只有岗位和名字，属于这位同事。
        </p>
      </section>

      <div className="role-grid">
        {roles.map((role, index) => (
          <RoleCard key={role.id} role={role} index={index} />
        ))}
      </div>

      <section className="roles-foot">
        <div className="roles-foot-mark"><BookOpen size={20} strokeWidth={1.5} /></div>
        <div>
          <h3>物种只是开始，岗位可以慢慢长。</h3>
          <p>自定义岗位可以借用任意一种动物的天性，比如“河狸 · 前端工程师”或“猫头鹰 · 安全评审”。新添的狐狸、野兔、刺猬、水獭只定义了画像和天性笔记，还没有预置岗位使命——先选天性，再写下属于它的岗位。旧的岗位卡也能随时重新编辑。</p>
        </div>
        <button type="button" className="btn btn-quiet" onClick={() => openDialog({ type: 'new-role' })}>
          <Plus size={16} /> 新建岗位
        </button>
      </section>
    </div>
  );
}
