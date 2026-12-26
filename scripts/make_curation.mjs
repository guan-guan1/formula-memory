// 一次性生成 content/curation.json：已知事实纠错 + 基础知识提示 + 重点条目精讲草稿。
// 精讲内容据现有条目与原课程资料整理，并用通行教材定义校对表述；未经第二人独立复核，不标“教材原文”。
import { SEED_FORMULAS } from '../src/data/seed.js';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
const R = String.raw;
const NOW = '2026-12-25T13:40:00.000Z';
const entries = {};
function cur(id, fields) { if (!SEED_FORMULAS.some(f => f.id === id)) throw new Error('unknown id ' + id); entries[id] = { ...(entries[id] || {}), ...fields }; }

// ---- 一、标题去 LaTeX 源码、拆分混装公式（用户反馈截图中的 F9-09 等） ----
cur('F9-09', {
  title: '弹簧振子的圆频率',
  latex: R`\omega=\sqrt{\dfrac{k}{m}}`, acceptedLatex: [R`\omega=\sqrt{\dfrac{k}{m}}`],
  symbols: R`$\omega$ 为圆频率，单位 $\mathrm{rad\cdot s^{-1}}$；$k$ 为弹簧劲度系数，单位 $\mathrm{N/m}$；$m$ 为振子质量，单位 $\mathrm{kg}$。`,
  conditions: '弹簧振子（线性回复力，轻弹簧质量不计）；在弹性限度内。单摆、复摆不适用本式，分别见 F9-20、F9-22。',
  source: '9-3 p.6（弹簧振子式亦见 9-1 p.7、9-4 p.1）；2026-12-25 纠错：仅保留弹簧振子的圆频率，单摆与复摆式子移至各自条目。',
  enrichmentLevel: 'deep'
});
cur('F9-24', {
  title: '复摆的圆频率',
  latex: R`\omega=\sqrt{\dfrac{mgl}{J}}`, acceptedLatex: [R`\omega=\sqrt{\dfrac{mgl}{J}}`],
  symbols: R`$\omega$ 为圆频率；$m$ 为复摆质量；$g$ 为重力加速度；$l$ 为质心到转轴的距离；$J$ 为复摆对转轴的转动惯量。`,
  conditions: R`复摆（绕固定水平轴转动的刚体）在 $\theta<5^{\circ}$ 小角近似下的自由振动。不是弹簧振子或单摆的通用式。`,
  source: R`9-3 p.6；2026-12-25 纠错：本式是复摆圆频率，仅保留 $\omega=\sqrt{mgl/J}$，并注明 $l$ 为质心到转轴距离；更完整的复摆推导与周期见 F9-22。`,
  enrichmentLevel: 'deep'
});
cur('F9-42', { title: '无阻尼 LC 电磁振荡的振荡方程' });
cur('F10-07', { title: '沿 x 轴正方向传播的平面简谐波波函数' });
cur('F10-13', { title: '沿 −x 轴方向传播的平面简谐波波函数' });
cur('F12-41', { title: 'ν mol 理想气体的内能' });
cur('F12-47', { title: '速率在 v 到 v+dv 内的分子数' });
cur('F14-17', { title: '两事件在 S′ 系中同时的条件' });

// ---- 二、重点条目精讲（据原条目符号与通行大学物理定义整理） ----
cur('F9-01', {
  intuition: R`简谐运动的核心不是某个装置，而是“加速度与相对平衡位置的位移成正比、方向相反”：$a=-\omega^2x$。弹簧振子是最常见的实现。`,
  equivNotes: R`$F=-kx$ 是弹簧振子的动力学方程；由 $a=F/m$ 得 $a=-(k/m)x$，再与简谐运动定义 $a=-\omega^2x$ 对照，才有 $\omega^2=k/m$（在 $m$ 不变时成立）。本条目只要求先写出主式 $F=-kx$，其余为推导链。`,
  derivation: R`1. 胡克定律：$F=-kx$（负号表示回复力指向平衡位置）。2. 牛顿第二定律 $F=ma$。3. 代入得 $a=-(k/m)x=-\omega^2x$，其中 $\omega=\sqrt{k/m}$。`,
  commonMistakes: R`把 $F=-kx$ 的 $x$ 当作振幅 $A$（$x$ 是相对平衡位置的瞬时位移）；漏写负号；误以为弹簧越重振子越快（应看 $m$ 在分母）。`,
  memoryTip: R`负号=拉力指向平衡位置；$\omega$ 由系统 $k,m$ 决定，与振幅无关。`,
  example: R`弹簧振子 $k=100\,\mathrm{N/m}$、$m=0.25\,\mathrm{kg}$：$\omega=\sqrt{100/0.25}=20\,\mathrm{rad/s}$，$T=\frac{2\pi}{\omega}\approx0.314\,\mathrm{s}$。`,
  enrichmentLevel: 'deep'
});
cur('F9-02', {
  intuition: R`微分方程 $\ddot{x}=-\omega^2x$ 说明：位移越偏离平衡位置，加速度越指向平衡位置；余弦（或正弦）函数正好满足它。$A$ 与 $\varphi$ 不由方程决定，而由初始位移和初始速度决定。`,
  equivNotes: R`原资料的“公式”行混入了方程、初始条件记号（$t=0$、$x=x_0$、$v=v_0$）与通解。主式只保留微分方程 $\ddot{x}=-\omega^2x$；通解 $x=A\cos(\omega t+\varphi)$ 是它的解，不是同一条件的另一种写法。`,
  derivation: R`1. 由弹簧振子 $a=-(k/m)x$，记 $\omega^2=k/m$，得 $\ddot{x}=-\omega^2x$。2. 令 $x=A\cos(\omega t+\varphi)$，求二阶导得 $\ddot{x}=-\omega^2A\cos(\omega t+\varphi)=-\omega^2x$，故满足方程。3. 两个待定常数 $A,\varphi$ 由 $x(0)=x_0$、$v(0)=v_0$ 确定。`,
  commonMistakes: R`把初始位移 $x_0$ 当成振幅 $A$（振幅还受初始速度影响）；把常数 $\omega$ 当成会随初始条件改变的参数（它由系统决定）；忘记二阶方程需要两个初始条件。`,
  memoryTip: R`“二阶导等于负常数乘自己”→正余弦；“两阶方程两个初始条件”定 $A,\varphi$。`,
  example: R`取 $x(0)=A$、$v(0)=0$，则 $\varphi=0$，解为 $x=A\cos\omega t$，速度 $v=-A\omega\sin\omega t$ 在 $t=0$ 为零，符合初始条件。`,
  enrichmentLevel: 'deep'
});
cur('F9-26', {
  intuition: R`简谐运动的势能 $E_p=\frac12kx^2$ 随位移的平方变化；动能与势能相互转化，但无阻尼时总机械能守恒，等于 $\frac12kA^2$。`,
  equivNotes: R`主式保留 $E_p=\frac12kx^2$；代入 $x=A\cos(\omega t+\varphi)$ 得到的是势能的另一种写法，不是第二个独立公式。总机械能 $E=\frac12kA^2$ 是本条目补充的关系，不能替代瞬时势能。`,
  derivation: R`由 $x=A\cos(\omega t+\varphi)$ 与 $k=m\omega^2$，$E_p=\frac12kx^2=\frac12kA^2\cos^2(\omega t+\varphi)$；$E_k=\frac12kA^2\sin^2(\omega t+\varphi)$。相加并用 $\sin^2+\cos^2=1$，得 $E=E_k+E_p=\frac12kA^2$。`,
  commonMistakes: R`把任意时刻的势能写成 $\frac12kA^2$（那是总能或最大势能）；误以为总机械能随时间周期变化；忘记总能量与振幅的平方成正比。`,
  memoryTip: '势能看位移、动能看速度；无阻尼弹簧振子的总能量不随时间变，振幅加倍则总能变为 4 倍。',
  example: '在平衡位置 $x=0$ 处势能为 0、动能最大；在最大位移处速度为零、势能等于总能量。',
  enrichmentLevel: 'deep'
});
cur('F9-20', {
  intuition: R`单摆在小角度下，重力沿切向的回复分力近似与角位移 $\theta$ 成正比，所以做角谐振动；圆频率只由摆长和重力加速度决定，与摆球质量和（小）振幅无关。`,
  equivNotes: R`$\omega^2=g/l$、$\omega=\sqrt{g/l}$ 与 $T=2\pi\sqrt{l/g}$ 是同一结论的等价写法；$\ddot{\theta}=-\omega^2\theta$ 是它满足的微分方程，$\theta=\theta_m\cos(\omega t+\varphi)$ 是振动解。默写主式即可，其他内容用于核对推导。`,
  derivation: R`重力对悬点的力矩 $M=-mgl\sin\theta$。小角 $\sin\theta\approx\theta$，得 $M\approx-mgl\theta$。由定轴转动定律 $J\ddot{\theta}=M$，单摆对悬点 $J=ml^2$，故 $\ddot{\theta}\approx-(g/l)\theta$。对照 $\ddot{\theta}=-\omega^2\theta$，得 $\omega^2=g/l$。`,
  commonMistakes: R`漏掉小角条件 $\theta<5^{circ}$；把摆长 $l$ 当成摆线长（应为悬点到摆球重心的距离）；误以为摆球越重周期越短；把 $T$ 与 $\omega$ 直接互换而漏 $2\pi$。`,
  memoryTip: R`单摆记“$l$ 在上、$g$ 在下”再取根号；$T=2\pi\sqrt{l/g}$ 中 $l$ 越大越慢。数值上 $l\approx1\,\mathrm{m}$ 时 $T\approx2\,\mathrm{s}$。`,
  example: R`$l=1.00\,\mathrm{m}$，取 $g=9.80\,\mathrm{m/s^2}$：$T=2\pi\sqrt{1.00/9.80}\approx2.01\,\mathrm{s}$，$\omega=\sqrt{g/l}\approx3.13\,\mathrm{rad/s}$。`,
  enrichmentLevel: 'deep'
});
cur('F9-22', {
  intuition: R`复摆是绕固定水平轴转动的刚体；小角时重力矩提供指向平衡位置的回复力矩。$\omega$ 由复摆质量、质心到转轴的距离 $l$、重力加速度以及绕转轴的转动惯量 $J$ 共同决定。`,
  equivNotes: R`$\omega=\sqrt{mgl/J}$ 与 $T=2\pi\sqrt{J/(mgl)}$ 互为等价写法；$\ddot{\theta}=-\omega^2\theta$ 是它满足的角谐振动方程，$\theta=\theta_m\cos(\omega t+\varphi)$ 是解，而不是可直接替代主式的等价公式。`,
  derivation: R`重力矩大小 $mgl\sin\theta$，小角 $\sin\theta\approx\theta$，方向与 $\theta$ 相反：$M\approx-mgl\theta$。由 $J\ddot{\theta}=M$ 得 $\ddot{\theta}=-\dfrac{mgl}{J}\theta$。对照 $\ddot{\theta}=-\omega^2\theta$，得 $\omega=\sqrt{mgl/J}$。`,
  commonMistakes: R`把 $l$ 当成刚体长度（应为质心到转轴距离）；$J$ 用了对质心的转动惯量而不是对同一转轴的转动惯量；漏掉小角近似；把复摆直接套成 $\sqrt{g/l}$（那是单摆的特例）。`,
  memoryTip: R`复摆比单摆多了转动惯量 $J$：$J$ 越大越慢（分母），$mgl$ 越大越快（分子）。平行轴定理常用来把 $J_C$ 换成绕转轴的 $J=J_C+ml^2$。`,
  example: R`质量 $m$、长 $L$ 的均匀细杆绕一端：$l=L/2$，$J=\frac13mL^2$，所以 $\omega=\sqrt{mg(L/2)/(\frac13mL^2)}=\sqrt{3g/(2L)}$，$T=2\pi\sqrt{2L/(3g)}$。`,
  enrichmentLevel: 'deep'
});
cur('F9-24', {
  intuition: R`复摆在小角度下做角谐振动，圆频率由重力提供的回复力矩与绕轴转动惯量之比决定：$\omega=\sqrt{mgl/J}$。$l$ 是质心到转轴的距离，$J$ 是对该转轴的转动惯量。`,
  equivNotes: R`本条目只保留复摆圆频率的一种写法 $\omega=\sqrt{mgl/J}$。周期式、微分方程和振动解见 F9-22；弹簧振子 $\omega=\sqrt{k/m}$ 见 F9-09；单摆 $\omega=\sqrt{g/l}$ 见 F9-20。三者不是同一公式的等价写法，适用对象不同。`,
  derivation: R`重力矩 $M=-mgl\sin\theta\approx-mgl\theta$，转动定律 $J\ddot{\theta}=M$，故 $\ddot{\theta}=-(mgl/J)\theta$，与 $\ddot{\theta}=-\omega^2\theta$ 比较即得。`,
  commonMistakes: R`把三个 $\omega$ 公式混背；$l$ 误作杆长或摆线长；$J$ 与转轴不对应；忽略 $\theta<5^{\circ}$ 条件。`,
  memoryTip: R`复摆“$mgl$ 在上、$J$ 在下”；$J$ 越大越慢，$mgl$ 越大越快。与 F9-22 是同一知识点的单式速记版。`,
  example: R`均匀细杆绕一端（长 $L$）：$l=L/2$，$J=mL^2/3$，$\omega=\sqrt{3g/(2L)}$。若误用单摆式 $\sqrt{g/l}=\sqrt{2g/L}$，结果不同（因 $J\ne ml^2$）。`,
  enrichmentLevel: 'deep'
});
cur('F9-42', {
  intuition: '无阻尼 LC 回路中，电容的电场能与电感的磁场能相互转换：电荷 $q$ 满足与弹簧振子同形的简谐振动微分方程，因此 $q$、电流 $i$、电压都按余弦/正弦交替变化，振荡不衰减。',
  equivNotes: R`原资料的“公式”行包含回路方程、$i=\mathrm{d}q/\mathrm{d}t$、二阶方程、$\omega^2=1/(LC)$、通解与周期，它们是同一推导链的不同层次，不是同条件的等价写法。主式只保留电荷的二阶微分方程。`,
  derivation: R`1. 电感两端电压为 $L\,\mathrm{d}i/\mathrm{d}t$，与电容电压平衡：$-L\,\mathrm{d}i/\mathrm{d}t=q/C$。2. 电流 $i=\mathrm{d}q/\mathrm{d}t$。3. 对时间求导并代入，得 $\mathrm{d}^2q/\mathrm{d}t^2=-\dfrac{1}{LC}q$。4. 与 $\ddot q=-\omega^2q$ 比较得 $\omega=1/\sqrt{LC}$，$T=2\pi\sqrt{LC}$。`,
  commonMistakes: R`把 $\omega$ 写成 $\sqrt{LC}$ 或 $1/(LC)$；把圆频率 $\omega$ 当频率 $\nu$（$\omega=2\pi\nu$）；认为有电阻时仍等幅振荡（有阻尼时应另加 $R$ 项）。`,
  memoryTip: R`LC 类比弹簧振子：$q\leftrightarrow x$，$L\leftrightarrow m$，$1/C\leftrightarrow k$；于是 $\omega=\sqrt{(1/C)/L}=1/\sqrt{LC}$，记住 $L$ 大或 $C$ 大都会变慢。`,
  example: R`$L=1.0\,\mathrm{mH}$、$C=1.0\,\mu\mathrm{F}$：$T=2\pi\sqrt{LC}=2\pi\sqrt{10^{-3}\cdot10^{-6}}\approx1.99\times10^{-4}\,\mathrm{s}$，$\nu=1/T\approx5.03\,\mathrm{kHz}$。`,
  enrichmentLevel: 'deep'
});
cur('F10-07', {
  intuition: R`波沿 $+x$ 方向以速度 $u$ 传播时，坐标 $x$ 处的质点比原点 $O$ 晚一段时间才重复同样的振动；它此刻的相位等于 $O$ 在 $t-x/u$ 时刻的相位，所以余弦中是 $\omega(t-x/u)+\varphi$。`,
  equivNotes: R`主式含 $\Delta t=x/u$ 的中间记号，去掉它就是常用写法 $y=A\cos[\omega(t-x/u)+\varphi]$。用 $\omega/u=2\pi/\lambda$ 可改写为 $A\cos(\omega t-2\pi x/\lambda+\varphi)$，二者等价。`,
  derivation: R`传播距离 $x$ 所需时间 $\Delta t=x/u$。$P$ 点在 $t$ 时刻的位移等于 $O$ 点在 $t-\Delta t$ 时刻的位移：$y_P(t)=y_O(t-\Delta t)=A\cos[\omega(t-\Delta t)+\varphi]$。代入 $\Delta t=x/u$ 即得主式。`,
  commonMistakes: R`把 $+x$ 传播的波函数写成 $t+x/u$（那是 $-x$ 方向）；混用波速 $u$ 与质点振动速度；漏写 $\varphi$ 或把它当成 $x$ 的函数；把 $A$ 写成随 $x$ 变化（平面简谐波在无吸收时振幅不变，球面波才随距离衰减）。`,
  memoryTip: R`“向哪边跑，哪边减”：向 $+x$ 用 $t-x/u$，向 $-x$ 用 $t+x/u$。$\omega$ 管时间演化，$2\pi/\lambda$ 管空间分布。`,
  example: R`沿 $+x$ 传播，$A=0.02\,\mathrm{m}$、$\omega=2\pi\,\mathrm{rad/s}$、$u=2\,\mathrm{m/s}$、$\varphi=0$：$y=0.02\cos[2\pi(t-x/2)]\,\mathrm{m}$。`,
  enrichmentLevel: 'deep'
});
cur('F10-33', {
  intuition: R`两列振幅、频率相同、沿相反方向传播的相干波叠加后成驻波：各点的振幅 $2A|\cos(2\pi x/\lambda)|$ 只随位置变化，各点都以同频率振荡，但波形不沿传播方向迁移。`,
  equivNotes: R`主式把 $y_1+y_2$ 化成空间因子 $2A\cos(2\pi x/\lambda)$ 与时间因子 $\cos(2\pi\nu t)$ 的乘积。$y_1,y_2$ 是参与叠加的两列行波，不是驻波的替代写法。`,
  derivation: R`设 $y_1=A\cos2\pi(\nu t-x/\lambda)$、$y_2=A\cos2\pi(\nu t+x/\lambda)$。由和差化积 $\cos\alpha+\cos\beta=2\cos\frac{\alpha+\beta}{2}\cos\frac{\alpha-\beta}{2}$，得 $y=y_1+y_2=2A\cos\dfrac{2\pi x}{\lambda}\cos2\pi\nu t$。`,
  commonMistakes: R`把合成振幅只写成时间函数，漏掉 $\cos(2\pi x/\lambda)$ 空间因子；把相邻波节间距当成 $\lambda$（应为 $\lambda/2$）；把驻波的波节与行波某时刻的节点混淆；误认为驻波能量随行波迁移（驻波能量在波节与波腹间往复）。`,
  memoryTip: R`驻波 = 空间余弦 × 时间余弦。波节位置 $x=2k\frac{\lambda}{4}=k\frac{\lambda}{2}$，波腹位置 $x=(2k+1)\frac{\lambda}{4}$；相邻波节（或相邻波腹）间距 $\lambda/2$。`,
  example: R`两列振幅均为 $A$ 的相向波形成驻波：波腹处振幅 $2A$，波节处恒为 0；相邻波节距离 $\lambda/2$。`,
  enrichmentLevel: 'deep'
});
cur('F10-40', {
  intuition: R`波源静止、观察者以速度 $v_o$ 运动时，介质中波速 $u$ 与波长不变；观察者迎面跑向波源，单位时间遇到更多完整波，接收频率升高为 $\nu'=\dfrac{u+v_o}{u}\nu$；背离波源时降低为 $\nu'=\dfrac{u-v_o}{u}\nu$。`,
  equivNotes: '两式分别对应“观察者靠近静止波源”和“观察者远离静止波源”两种情形，不是同一情形的两种等价写法。使用前先确定观察者运动方向。',
  derivation: R`观察者静止时接收频率 $\nu=u/\lambda$。以速度 $v_o$ 靠近波源时，单位时间经历的波程为 $u+v_o$，故 $\nu'=(u+v_o)/\lambda=\frac{u+v_o}{u}\nu$；远离时相对波程为 $u-v_o$。`,
  commonMistakes: R`把分母写成 $u\mp v_o$（那是波源运动时波长改变的情形）；不区分靠近/远离而漏掉符号；把 $v_o$ 代入后超过声速仍盲套公式。`,
  memoryTip: R`观察者动→介质中波速不变，变的是“每秒追上的波数”，所以改分子 $u\pm v_o$：靠近取加，远离取减。`,
  example: R`声速 $u=340\,\mathrm{m/s}$，静止波源频率 $\nu$，观察者以 $v_o=34\,\mathrm{m/s}$ 迎着波源运动：$\nu'=\dfrac{340+34}{340}\nu=1.1\nu$。`,
  enrichmentLevel: 'deep'
});
cur('F10-41', {
  intuition: R`观察者静止、波源以速度 $v_s$ 运动时，波在介质中传播的速度仍为 $u$，但每个周期波源移动使波前在运动方向上被压缩（或拉长），波长改变，所以接收频率改变：波源靠近观察者时 $\nu'=\dfrac{u}{u-v_s}\nu$，远离时 $\nu'=\dfrac{u}{u+v_s}\nu$。`,
  equivNotes: R`两个频率式分别对应波源靠近与远离静止观察者；$T'=(\lambda-v_sT)/u$ 是波前到达周期的推导中间量，不是独立公式。必须注明波源运动方向后再选式。`,
  derivation: R`波源向观察者运动时，一个周期 $T$ 内波源前进 $v_sT$，此前发出的波前前进 $uT$，二者距离即被压缩的波长 $\lambda'=(u-v_s)T$。观察者静止，接收频率 $\nu'=u/\lambda'=\dfrac{u}{(u-v_s)T}=\dfrac{u}{u-v_s}\nu$。波源远离时波长变为 $(u+v_s)T$，得 $\nu'=\dfrac{u}{u+v_s}\nu$。`,
  commonMistakes: R`与观察者运动的情形混淆（源动改波长，分母变；观动改相对波速，分子变）；不说明 $v_s$ 的正负方向直接套式；$v_s\ge u$ 时（如超音速运动）仍直接使用会产生激波，简单公式不再适用。`,
  memoryTip: R`“源追着波跑→波长挤短→频率变高”，分母为 $u-v_s$；源远离→分母 $u+v_s$。记住波速 $u$ 本身不被波源速度改变（介质决定）。`,
  example: R`鸣笛频率为 $\nu$ 的救护车以 $v_s=0.1u$ 驶近静止观察者：$\nu'=\dfrac{u}{u-0.1u}\nu=\dfrac{1}{0.9}\nu\approx1.11\nu$。`,
  enrichmentLevel: 'deep'
});
cur('F11-28', {
  intuition: R`垂直入射薄膜干涉中，两条反射光的光程差主要来自光在膜内往返的几何路程折合成的光程 $2dn_2$；但每次“从光疏介质射向光密介质”的反射还会带来 $\lambda/2$ 的半波损失，必须数清两个界面各有几次。`,
  equivNotes: R`原资料把条件标记（$i=0$、$n_2>n_1$、$n_3>n_2>n_1$）与两种结论混写在同一行，初学者会误以为可通用。主式只保留“两次反射中恰有一次发生半波损失”的常见情形 $\Delta_r=2dn_2+\lambda/2$；若两次都发生或都不发生（彼此抵消），才是 $\Delta_r=2dn_2$。两种情形结构不同，不是同条件等价写法。`,
  derivation: R`反射光1在膜上表面反射，光2进入膜、经下表面反射后再穿出。光2比光1多走膜内往返路程 $2d$，对应光程 $2dn_2$。再逐界面判断半波损失：从 $n_1$ 到 $n_2$ 界面反射若 $n_2>n_1$ 有一次；从 $n_2$ 到 $n_3$ 界面反射若 $n_3>n_2$ 有一次；两次都有则相互抵消。`,
  commonMistakes: R`不看折射率相对大小就多写或漏写 $\lambda/2$；把膜内光程写成 $2d$（漏了乘 $n_2$）；把光程差公式和加强/减弱条件混在一起不作判断；忘记条件 $i=0$（垂直入射）时才直接写 $2dn_2$。`,
  memoryTip: R`先画两条反射光线：一条在上表面反射，一条进膜后在下表面反射。光程“$2d$ 还要乘膜折射率 $n_2$”；再看两个界面各有几次光密反射：一次→加 $\lambda/2$，零次或两次→不加。`,
  example: R`空气($n_1=1$)–膜($n_2=1.38$)–玻璃($n_3=1.5$)，垂直入射：上表面反射有半波损失，下表面反射无，因此 $\Delta_r=2dn_2+\lambda/2$。`,
  enrichmentLevel: 'deep'
});
cur('F11-61', {
  intuition: R`单缝衍射中央明纹的半角宽度由第一级暗纹给出：$\theta_1\approx\lambda/b$（$b$ 为缝宽），所以中央明纹全角宽约为 $2\lambda/b$；缝越窄或波长越长，衍射越显著、中央明纹越宽。`,
  equivNotes: R`三种写法分别给角范围、透镜焦平面上的线范围、中央明纹线宽，是同一角宽度在“小角近似 + 薄透镜”下的等价表示：$x\approx f\theta$。答题时主式写角范围，$l_0=2f\lambda/b$ 为中央明纹线宽，不是半角宽。`,
  derivation: R`单缝暗纹条件 $b\sin\theta=k\lambda$（$k=\pm1,\pm2,\dots$）。第一级暗纹 $k=1$，$\sin\theta_1=\lambda/b$；小角下 $\sin\theta\approx\theta$，中央明纹在 $-\theta_1<\theta<\theta_1$ 之间，故全角宽 $2\lambda/b$。经焦距为 $f$ 的透镜会聚后，屏上线坐标 $x\approx f\theta$，中央明纹线宽 $l_0=2f\lambda/b$。`,
  commonMistakes: R`把半角宽 $\lambda/b$ 当成中央明纹全角宽（漏乘 2）；与双缝干涉条纹间距 $d'/d\lambda$ 混淆（单缝用缝宽 $b$，双缝用双缝间距 $d$）；把 $b$ 与光栅常数 $d=b+b'$ 混用；不注明小角条件。`,
  memoryTip: R`单缝“中央亮纹特宽，是旁边亮纹的两倍”。暗纹 $b\sin\theta=k\lambda$；中央半角宽 $\lambda/b$，全宽 $2\lambda/b$。缝宽 $b$ 越小，中央明纹越宽。`,
  example: R`$\lambda=600\,\mathrm{nm}$ 光垂直照 $b=0.10\,\mathrm{mm}$ 的单缝：$\theta_1\approx\lambda/b=600\times10^{-9}/1.0\times10^{-4}=6.0\times10^{-3}\,\mathrm{rad}$，全角宽约 $1.2\times10^{-2}\,\mathrm{rad}$。`,
  enrichmentLevel: 'deep'
});
cur('F11-78', {
  intuition: R`线偏振光通过检偏器时，只有沿检偏器透光轴方向的振幅分量能通过：$E=E_0\cos\alpha$。光强与振幅平方成正比，所以 $I=I_0\cos^2\alpha$，$\alpha$ 是入射光偏振方向与透光轴的夹角。`,
  equivNotes: R`主式 $E=E_0\cos\alpha$ 是振幅投影关系；$I/I_0=E^2/E_0^2$ 是光强定义；$I=I_0\cos^2\alpha$ 是最终光强结果。三者描述同一物理，但答题时常用的是 $I=I_0\cos^2\alpha$（主式与光强版都列，便于对照）；$I_0$ 是进入检偏器的线偏振光光强，不是自然光总光强。`,
  derivation: R`入射的线偏振光振幅 $E_0$，其沿透光轴的分量 $E=E_0\cos\alpha$，垂直分量被吸收。各向同性介质中 $I\propto E^2$，故 $I/I_0=(E/E_0)^2=\cos^2\alpha$，即 $I=I_0\cos^2\alpha$。`,
  commonMistakes: R`把 $\cos^2\alpha$ 写成 $\cos\alpha$；$\alpha$ 取成了两偏振片透光轴夹角本身却仍把 $I_0$ 当自然光光强（自然光先过起偏器后光强变为 $I_0/2$）；忘记 $\alpha$ 取两透光轴夹角（锐角）。`,
  memoryTip: R`振幅先投影（$\cos\alpha$），光强是振幅平方，所以平方。$\alpha=0$ 全透过，$\alpha=90^\circ$ 全消光。`,
  example: R`线偏振光 $I_0$ 通过透光轴与偏振方向成 $60^\circ$ 的检偏器：$I=I_0\cos^2 60^\circ=I_0/4$。若入射的是自然光强 $I_N$，则先经理想起偏器得 $I_0=I_N/2$，再经检偏器得 $I=(I_N/2)\cos^2\alpha$。`,
  enrichmentLevel: 'deep'
});
cur('F12-41', {
  intuition: R`理想气体内能是所有分子无规则运动动能的总和。能量均分定理给出每个自由度平均动能 $\frac12kT$（每个分子），对 $\nu$ mol 气体为 $\nu N_A\cdot\frac{i}{2}kT=\nu\frac{i}{2}RT$；内能只与温度和物质的量有关（一定量、一定自由度时），与体积、压强无直接关系。`,
  equivNotes: R`没有第二个同条件等价写法。使用本式时 $i$ 是该模型下每个分子的自由度数（单原子 $i=3$；刚性双原子 $i=5$；刚性多原子 $i=6$，按课程采用的经典模型），$\nu$ 是物质的量（mol），不是分子数。`,
  derivation: R`能量均分定理：平衡态下每个自由度平均分配 $\frac12kT$ 的动能（此处 $k$ 为玻尔兹曼常量）。一个分子有 $i$ 个自由度，平均动能 $i\cdot\frac12kT$。$\nu$ mol 气体有 $\nu N_A$ 个分子，乘 $k N_A=R$，得 $E=\nu\frac{i}{2}RT$。`,
  commonMistakes: R`把 $\nu$ 当成分子数 $N$（分子数时是 $E=N\frac{i}{2}kT$）；把 $i$ 当分子个数；对非理想气体或非平衡态仍套用；温度不用热力学温度；单原子气体误取 $i=5$。`,
  memoryTip: R`“每个自由度每摩尔分到 $\frac12RT$”：$E=\nu\cdot i\cdot\frac12RT$。先确定分子模型下的 $i$，再乘摩尔数 $\nu$。`,
  example: R`$\nu=2\,\mathrm{mol}$ 的单原子理想气体（$i=3$），$T=300\,\mathrm{K}$：$E=\nu\frac{i}{2}RT=2\times\frac32\times8.31\times300\approx7.48\times10^{3}\,\mathrm{J}$。相同条件下刚性双原子气体 $i=5$，内能约为 $1.25\times10^{4}\,\mathrm{J}$。`,
  enrichmentLevel: 'deep'
});
cur('F13-55', {
  intuition: R`熵是系统无序程度的量度。孤立系统（或可逆绝热过程的系统）中熵永不减少：可逆过程 $\Delta S=0$，不可逆自发过程 $\Delta S>0$，这就是熵增加原理。`,
  equivNotes: R`三行是同一原理在不同情形下的表述，不是同一过程的等价写法：$\Delta S\ge0$ 是合并写法，具体取等或取正取决于可逆/不可逆；均以“孤立系统”或“绝热过程”为前提。普通有热交换的非孤立系统不能直接只看 $\Delta S\ge0$ 判定过程方向。`,
  derivation: R`由热力学第二定律的克劳修斯表述可推出克劳修斯不等式 $\oint\frac{\delta Q}{T}\le0$，对可逆过程取等号，由此定义熵变 $\mathrm dS=\frac{\delta Q_{可逆}}{T}$。对孤立系统 $\delta Q=0$，可逆过程 $\mathrm dS=0$，不可逆自发过程熵变大于零。`,
  commonMistakes: R`把 $\Delta S\ge0$ 无条件用于任何系统（忘记孤立/绝热前提）；把熵增与“能量不守恒”混为一谈；以为熵是绝对不可逆地增加、可逆过程也会增熵。`,
  memoryTip: R`记“孤立系统：可逆不变、自发增大”；关键词是“孤立”或“绝热”。若系统与外界有热交换，应比较系统+环境的总熵变。`,
  example: R`理想气体向真空绝热自由膨胀（初末温度相同）：此过程为不可逆绝热过程，$\Delta S>0$；若换为可逆等温膨胀到同样体积，则要吸热，$\Delta S=Q/T>0$。可逆绝热（等熵）过程则 $\Delta S=0$。`,
  enrichmentLevel: 'deep'
});
cur('F14-17', {
  intuition: R`在 $S$ 系中不同地点（$\Delta x\ne0$）同时发生的两个事件，在相对 $S$ 沿 $x$ 轴以速度 $v$ 运动的 $S'$ 系中一般不再同时；反之，若要它们在 $S'$ 系中同时（$\Delta t'=0$），它们在 $S$ 系中的时间差必须正好等于 $\dfrac{v}{c^2}\Delta x$。这说明“同时”是相对的。`,
  equivNotes: R`主式是特定条件下（要求在 $S'$ 系同时）的结论关系，不是对任意两事件都成立的恒等式。使用它之前必须确认两事件的 $\Delta t'=0$；若两事件在 $S$ 系中同地（$\Delta x=0$），则同时具有绝对性，$\Delta t=0$ 时任何惯性系都同时。`,
  derivation: R`洛伦兹时间变换：$\Delta t'=\gamma\left(\Delta t-\dfrac{v}{c^2}\Delta x\right)$，其中 $\gamma=1/\sqrt{1-v^2/c^2}$。令 $\Delta t'=0$（在 $S'$ 系同时），因 $\gamma\ne0$，得 $\Delta t-\dfrac{v}{c^2}\Delta x=0$，即 $\Delta t=\dfrac{v}{c^2}\Delta x$。`,
  commonMistakes: R`把 $\Delta t$ 与 $\Delta t'$ 所属参考系弄反；忽略 $\Delta x\ne0$（不同地）前提；认为 $\Delta t'=0$ 时 $\Delta t$ 一定也为零；把 $\Delta x$ 当成两参考系间的距离而不是两事件在 $S$ 系的空间间隔。`,
  memoryTip: R`从洛伦兹时间变换出发：同时意味着 $\Delta t'=0$，移项得 $\Delta t=\frac{v}{c^2}\Delta x$。若 $\Delta x=0$（同地），则同时与参考系无关。`,
  example: R`在 $S$ 系两事件相距 $\Delta x=1.0\times10^{6}\,\mathrm{m}$；若 $S'$ 系相对 $S$ 系沿 $x$ 轴以 $v=0.6c$ 运动，求它们在 $S'$ 系同时时 $S$ 系的时间差：$\Delta t=\dfrac{v\Delta x}{c^2}=\dfrac{0.6c\cdot\Delta x}{c^2}\approx2.0\times10^{-3}\,\mathrm{s}$。`,
  enrichmentLevel: 'deep'
});
cur('F14-20', {
  intuition: R`在与物体相对静止的参考系中测得的长度叫固有长度 $l_0$，是最长的；在物体沿其长度方向以速率 $v$ 运动的参考系中，沿运动方向测得的长度 $l$ 缩短为 $l_0\sqrt{1-v^2/c^2}$。垂直运动方向的长度不变。`,
  equivNotes: R`$l_0$ 是固有长度（原长），$l$ 是相对运动参考系测得的长度；$v=0$ 时两者相等。$\sqrt{1-v^2/c^2}=1/\gamma$，$\gamma\ge1$，所以 $l\le l_0$。没有“$l_0=l\sqrt{1-v^2/c^2}$”这种写法；不要把两个符号对调。`,
  derivation: R`由洛伦兹坐标变换的差值 $\Delta x'=\gamma(\Delta x-v\Delta t)$。长度测量要求“同时测两端”，在观察者系（事件同时）$\Delta t=0$，得 $\Delta x'=\gamma\Delta x$；把固有长度记为 $l_0=\Delta x'$，运动系测得的长度 $l=\Delta x$，则 $l=l_0/\gamma=l_0\sqrt{1-v^2/c^2}$。`,
  commonMistakes: R`把“运动物体长度变短”用反（应是测得的运动尺 $l<l_0$）；以为垂直运动方向也收缩；把固有长度与运动系长度对调；把长度收缩误当成视觉观测到的形状畸变（测量定义不同）。`,
  memoryTip: R`固有长度最长，运动测得短：$l=l_0/\gamma=l_0\sqrt{1-v^2/c^2}$，$\gamma\ge1$。收缩只发生在运动方向；速度越大收缩越明显。`,
  example: R`固有长度 $l_0=1.0\,\mathrm{m}$ 的尺沿长度方向以 $v=0.6c$ 运动，$\sqrt{1-0.36}=0.8$，观察者测得 $l=0.80\,\mathrm{m}$；垂直方向的厚度不变。`,
  enrichmentLevel: 'deep'
});
cur('F14-24', {
  intuition: R`在事件发生地相对静止的系中，测得同地两事件的时间间隔叫固有时 $\Delta t_0$，它最短；在相对该物体以速度 $v$ 运动的参考系中，测得的时间间隔 $\Delta t=\gamma\Delta t_0$ 更长，称为时间延缓（动钟变慢）。`,
  equivNotes: R`$\Delta t_0$（原资料也写 $\Delta t'$）是固有时，要求两事件在同一地点发生；$\Delta t$ 是相对运动参考系测得的时间。$\Delta t>\Delta t_0$ 是结论不等式，不是公式；$v\ll c$ 时 $\Delta t\approx\Delta t'$ 是非相对论极限。注意 $\gamma=1/\sqrt{1-v^2/c^2}\ge1$，所以应乘 $\gamma$ 后变大，不是变小。`,
  derivation: R`由洛伦兹时间变换 $\Delta t=\gamma(\Delta t'+\frac{v}{c^2}\Delta x')$。固有时对应两事件在 $S'$ 系同地发生，$\Delta x'=0$，故 $\Delta t=\gamma\Delta t'$；其中 $\Delta t'=\Delta t_0$。也可用光子钟模型：光在相对运动的镜间往返一次，观察者看到光走折线更长，而光速不变，所以耗时更长。`,
  commonMistakes: R`把 $\Delta t$ 与 $\Delta t_0$ 对调；误写成 $\Delta t=\Delta t_0/\gamma$（用反）；把“动钟变慢”理解为运动系内所有过程的时间都不变；忘记固有时是同地两事件间隔；把 $\gamma$ 当成小于 1。`,
  memoryTip: R`“谁测同地两事件，谁的时间最短（固有时）”；要算运动系看到的时间，用固有时乘 $\gamma$（变大）。$v=0.6c$ 时 $\gamma=1.25$；$v=0.8c$ 时 $\gamma\approx1.67$。`,
  example: R`某不稳定粒子静止寿命 $\Delta t_0=1.0\,\mu\mathrm{s}$，若以 $v=0.8c$ 运动，实验室测得寿命 $\Delta t=\gamma\Delta t_0\approx1.67\,\mu\mathrm{s}$；它在这段时间内飞行的距离约 $0.8c\times1.67\,\mu\mathrm{s}\approx400\,\mathrm{m}$。`,
  enrichmentLevel: 'deep'
});
cur('F14-36', {
  intuition: R`相对论中能量与动量满足“勾股关系” $E^2=E_0^2+p^2c^2$，其中 $E_0=m_0c^2$ 是静能，$E$ 是总能量，$p$ 是相对论动量。对静质量为零的粒子（如光子），$E_0=0$，严格有 $E=pc$；对静质量不为零、加速到 $E\gg E_0$ 的粒子，$E\approx pc$ 是很好的近似。`,
  equivNotes: R`原资料把定义式 $E=mc^2=\gamma m_0c^2$、$p=mv=\gamma m_0v$、中间推导 $(mc^2)^2=(m_0c^2)^2+m^2v^2c^2$、结果 $E^2=E_0^2+p^2c^2$、记号 $E_0=m_0c^2$ 和极限 $E\approx pc$ 混列。它们不是同条件的等价写法：主结论是 $E^2=E_0^2+p^2c^2$；$E=pc$ 对光子精确、对有静质量粒子仅在 $E\gg E_0$ 时近似；$p=Ev/c^2$ 可用于有质量粒子，但 $p=mc$ 仅静止质量为零时成立。`,
  derivation: R`由定义 $E=\gamma m_0c^2$、$p=\gamma m_0v$，计算 $E^2-p^2c^2=\gamma^2m_0^2c^4(1-v^2/c^2)=m_0^2c^4$（因为 $\gamma^2(1-v^2/c^2)=1$），所以 $E^2=m_0^2c^4+p^2c^2=E_0^2+p^2c^2$。对光子 $m_0=0$，得 $E=pc$；对 $E\gg E_0$ 的有质量粒子，$E_0^2$ 相对 $E^2$ 可忽略，也近似有 $E\approx pc$。`,
  commonMistakes: R`把 $E=pc$ 用在低速有质量物体上；混淆总能量 $E$ 与静能 $E_0$；把光子代入 $p=m_0v$ 得 0 而困惑（光子 $m_0=0$，动量由 $p=h/\lambda$、$E=pc$ 给出）；把 $E=mc^2$ 中的 $m$ 误当静质量而不区分 $m=\gamma m_0$。`,
  memoryTip: R`记勾股式 $E^2=(m_0c^2)^2+(pc)^2$：静能与动量项是两条直角边，总能量是斜边。光子 $m_0=0$ 时斜边等于动量项；有质量粒子静止时 $p=0$，$E=E_0=m_0c^2$。`,
  example: R`光子：$m_0=0$，$p=h/\lambda$，$E=h\nu=hc/\lambda=pc$。电子静能 $m_0c^2\approx0.511\,\mathrm{MeV}$：当总能量 $E=5.11\,\mathrm{MeV}$（静能的 10 倍）时，$E\approx pc$ 的误差约 $0.5\%$。`,
  enrichmentLevel: 'deep'
});


// ---- 四、生成：纠错与精讲覆盖 + 其余条目自动基础提示（不编造推导/例题） ----
const TITLE_FIX = { 'F9-42': '无阻尼 LC 电磁振荡的振荡方程', 'F10-07': '沿 x 轴正方向传播的平面简谐波波函数', 'F12-41': 'ν mol 理想气体的内能', 'F12-47': '速率在 v 到 v+dv 内的分子数', 'F14-17': '两事件在 S′ 系中同时的条件' };
const out = {};
const seen = new Set();
for (const f of SEED_FORMULAS) {
  const c = entries[f.id] || {};
  const e = { ...f, ...c };
  seen.add(f.id);
  if (c.acceptedLatex === undefined) {
    e.acceptedLatex = [e.latex];
    if (!e.equivNotes) {
      const multi = Array.isArray(f.acceptedLatex) && f.acceptedLatex.length > 1;
      e.equivNotes = e.enrichmentLevel === 'deep' ? '本式只给主结论；原资料同栏其余片段属于推导中间步骤、条件标记或不同情形，均已拆分到推导/条件或说明中，不视为等价写法。' : (multi ? '原资料在此栏包含多个片段（如中间推导、条件标记或不同情形）。本工具已把主式保留为唯一默写标准，其余内容不再作为“等价写法”展示；若需补充严格等价写法，请核对教材后手动编辑。' : '本条目暂无额外等价写法说明；请以主式与适用条件为准。');
    }
  }
  if (!e.intuition) {
    e.enrichmentLevel = 'basic';
    e.intuition = `本式表达「${e.title}」所描述的定量关系。先逐项认清符号与适用条件，再回忆等号左右两边各量的关系，最后默写出主式。`;
  }
  if (c.enrichmentLevel === undefined && e.enrichmentLevel === undefined) e.enrichmentLevel = 'basic';
  if (!e.memoryTip) e.memoryTip = '先口述公式名称与用途，再默写主式；写完逐项核对符号、系数、幂次和适用条件，不要只背外形。';
  if (!e.equivNotes) e.equivNotes = '本条目暂无额外等价写法说明；请以主式与适用条件为准。';
  if (e.title.includes('$')) { if (!TITLE_FIX[f.id]) throw new Error('title fix missing ' + f.id); e.title = TITLE_FIX[f.id]; }
  if (!e.equivNotes) e.equivNotes = '本条目暂无额外等价写法说明；请以主式与适用条件为准。';
  if (e.title.includes('$')) { if (!TITLE_FIX[f.id]) throw new Error('title fix missing ' + f.id); e.title = TITLE_FIX[f.id]; }
  out[f.id] = { ...c, title: e.title, acceptedLatex: e.acceptedLatex, intuition: e.intuition, equivNotes: e.equivNotes, memoryTip: e.memoryTip, enrichmentLevel: e.enrichmentLevel };
}
for (const id of Object.keys(entries)) if (!seen.has(id)) throw new Error('curation id not found: ' + id);

// ---- 五、全库优化补丁：逐条核对 202 条标题与主式，统一修复名式不符/概念条目等 ----
const OPT_FILE = new URL('../content/library_optimization.json', import.meta.url);
if (existsSync(OPT_FILE)) {
  const opt = JSON.parse(readFileSync(OPT_FILE, 'utf8'));
  for (const [id, patch] of Object.entries(opt.entries || {})) {
    if (!out[id]) throw new Error('optimization id not found: ' + id);
    const oldTitle = out[id].title;
    out[id] = { ...out[id], ...patch };
    if (patch.title && patch.title !== oldTitle && !patch.aliases) out[id].aliases = Array.from(new Set([...(out[id].aliases || []), oldTitle]));
  }
}
// ---- 五之补充、应用 2026-12-26 逐条复核结果（由用户提供的 GPT/Gemini 复核 JSON 整理） ----
const REVIEW_FILE = new URL('../content/review_results_2026-12-26.json', import.meta.url);
if (existsSync(REVIEW_FILE)) {
  const reviews = JSON.parse(readFileSync(REVIEW_FILE, 'utf8'));
  for (const r of reviews) {
    const item = out[r.id];
    if (!item) throw new Error('review id not found: ' + r.id);
    if (r.title && r.title.trim()) {
      const old = item.title; item.title = r.title.trim();
      if (old && old !== item.title) item.aliases = Array.from(new Set([...(item.aliases || []), old]));
    }
    if (r.latex && r.latex.trim()) { item.latex = r.latex.trim(); item.acceptedLatex = [item.latex]; }
    item.aiReview = r.verdict === 'pass' ? 'pass' : 'revised';
    item.aiReviewedAt = '2026-12-26';
    for (const [k, v] of Object.entries(r.correctedFields || {})) {
      if (['symbols', 'conditions', 'intuition', 'equivNotes', 'derivation', 'commonMistakes', 'example', 'memoryTip'].includes(k) && typeof v === 'string') item[k] = v;
    }
  }
}
// 复核后仅剩的少量讲解斜线分式，由维护者人工统一为上下分式（不改公式与含义）
const slashFix = (id, key, pairs) => { const base = SEED_FORMULAS.find(f => f.id === id) || {}; let v = String(out[id][key] || base[key] || ''); if (!v) throw new Error('slashFix 源字段为空: ' + id + '.' + key); for (const [a, b] of pairs) v = v.split(a).join(b); out[id][key] = v; };
slashFix('F9-24', 'derivation', [['-(mgl/J)\\theta', '-\\dfrac{mgl}{J}\\theta']]);
slashFix('F10-24', 'equivNotes', [['A_1/A_2=r_2/r_1', '\\dfrac{A_1}{A_2}=\\dfrac{r_2}{r_1}']]);
slashFix('F13-30', 'symbols', [['\\gamma=C_{p,\\mathrm{m}}/C_{V,\\mathrm{m}}', '\\gamma=\\dfrac{C_{p,\\mathrm{m}}}{C_{V,\\mathrm{m}}}']]);
slashFix('F14-22', 'intuition', [['2d/c', '\\dfrac{2d}{c}']]);
slashFix('F14-22', 'memoryTip', [['2d/c', '\\dfrac{2d}{c}']]);
slashFix('DE-25', 'commonMistakes', [['2V_{CC}/3', '\\dfrac{2V_{CC}}{3}'], ['V_{CC}/3', '\\dfrac{V_{CC}}{3}']]);
slashFix('EC11-09', 'commonMistakes', [['H=U_2/U_1', 'H=\\dfrac{U_2}{U_1}']]);
slashFix('EC15-04', 'symbols', [['\\dot x=dx/dt', '\\dot x=\\dfrac{\\mathrm{d}x}{\\mathrm{d}t}']]);

// ---- 六、排版规范化：^{circ} 度数、ddot 改为教科书式二阶导；只作用于讲解文本字段 ----
const TEXT_FIELDS = ['symbols', 'conditions', 'intuition', 'equivNotes', 'derivation', 'commonMistakes', 'example', 'memoryTip'];
function normalizeMathText(text) {
  if (typeof text !== 'string' || !text) return text;
  return text
    .replace(/\^\{circ\}/g, '^{\\circ}')
    .replace(/\\ddot\s*\{([^{}]+)\}/g, (_, v) => '\\dfrac{\\mathrm{d}^{2}' + v + '}{\\mathrm{d}t^{2}}')
    .replace(/\\ddot\s*([A-Za-z])/g, (_, v) => '\\dfrac{\\mathrm{d}^{2}' + v + '}{\\mathrm{d}t^{2}}');
}
for (const item of Object.values(out)) {
  for (const key of TEXT_FIELDS) if (typeof item[key] === 'string') item[key] = normalizeMathText(item[key]);
}

const payload = { version: '2026-12-26.2', generatedAt: NOW, note: '标题与混装公式纠错、全库名式核对优化、基础提示与重点精讲草稿。精讲据课程资料、通行教材定义整理，不是教材原文引用，未经第二人独立复核；其余基础条目仍需后续逐条补充推导/例题。', entries: out };
writeFileSync(new URL('../content/curation.json', import.meta.url), JSON.stringify(payload, null, 2) + '\n');
console.log('curation entries', Object.keys(out).length, 'user-overridden', Object.keys(entries).length);
