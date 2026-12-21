import { useId } from 'react';

export function SproutMark({ size = 32, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path d="M24 42V21" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M24 28C15 28 10 22 9 14C17 13 24 18 24 28Z" fill={color} opacity=".92" />
      <path d="M24 21C25 12 31 7 40 7C40 16 34 22 24 21Z" fill={color} opacity=".75" />
      <path d="M24 36C31 36 37 32 39 26" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
      <circle cx="38" cy="17" r="2.3" fill={color} />
    </svg>
  );
}

export function FieldStamp({ size = 286 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <div className="field-stamp" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 280 280" width={size} height={size}>
        <defs>
          <path id={`${id}-text-circle`} d="M140 140 m -108,0 a108,108 0 1,1 216,0 a108,108 0 1,1 -216,0" />
          <path id={`${id}-inner-circle`} d="M140 140 m -86,0 a86,86 0 1,0 172,0 a86,86 0 1,0 -172,0" />
        </defs>
        <circle cx="140" cy="140" r="131" fill="#F8F1E2" stroke="#D6CAB4" strokeWidth="1.5" />
        <circle cx="140" cy="140" r="126" fill="none" stroke="#526C54" strokeWidth="1" opacity=".6" />
        <circle cx="140" cy="140" r="101" fill="none" stroke="#526C54" strokeWidth="1" opacity=".55" />
        <circle cx="140" cy="140" r="95" fill="#EEE6D4" opacity=".7" />
        <text fontFamily="Fraunces, Georgia, serif" fontSize="12.5" letterSpacing="2.9" fill="#415542" fontWeight="600">
          <textPath href={`#${id}-text-circle`} startOffset="0">
            WOODLAND CREW · FIELD STATION · EST. 2026 ·
          </textPath>
        </text>
        <text fontFamily="Fraunces, Georgia, serif" fontSize="8.8" letterSpacing="3.1" fill="#7B8674" fontWeight="600">
          <textPath href={`#${id}-inner-circle`} startOffset="4%">
            TEND · TINKER · TEST · TELL THE TALE ·
          </textPath>
        </text>
        {/* hills and sun */}
        <circle cx="140" cy="125" r="37" fill="#D8AF66" opacity=".8" />
        <path d="M89 165C108 140 125 137 143 153C156 133 175 126 195 152V168H89Z" fill="#6D8467" />
        <path d="M88 168C115 152 150 159 194 162V178H88Z" fill="#425D49" />
        <g stroke="#F7F0E0" strokeWidth="2" fill="none" strokeLinecap="round" opacity=".8">
          <path d="M118 165C129 160 144 163 158 162" />
          <path d="M151 144C156 149 157 154 155 160" />
        </g>
        {/* small sprig on the foreground hill */}
        <g transform="translate(100 168)" fill="none" stroke="#F7F0E0" strokeWidth="2" strokeLinecap="round">
          <path d="M8 6 Q9 -3 13 -9" />
          <path d="M11 -3 Q5 -8 2 -6 Q4 -1 11 -3Z" fill="#F7F0E0" stroke="none" />
          <path d="M12 -5 Q18 -11 21 -8 Q18 -3 12 -5Z" fill="#F7F0E0" stroke="none" />
        </g>
        {/* stars and ticks */}
        <g fill="#A2643F">
          <circle cx="84" cy="98" r="2.4" />
          <circle cx="198" cy="111" r="2.4" />
          <path d="M140 45l2.4 6.6l6.6 2.4l-6.6 2.4l-2.4 6.6l-2.4 -6.6l-6.6 -2.4l6.6 -2.4Z" />
        </g>
        <g stroke="#7C8B75" strokeWidth="1.4" strokeLinecap="round">
          <path d="M140 209V218" />
          <path d="M69 140H60" />
          <path d="M211 140H220" />
        </g>
        <text x="140" y="236" textAnchor="middle" fontFamily="'ZCOOL XiaoWei', serif" fontSize="16" fill="#334938" letterSpacing="2">
          林地同事
        </text>
      </svg>
    </div>
  );
}

export function ContourBackdrop() {
  return (
    <svg className="contour-backdrop" viewBox="0 0 1200 700" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1">
        <path d="M1002 -80 C905 30 1090 57 1048 162 C1010 255 855 284 948 391 C1026 482 936 571 1078 626 C1159 659 1226 735 1288 817" />
        <path d="M1061 -78 C955 19 1166 63 1110 177 C1057 286 913 296 1001 391 C1085 482 1005 548 1147 600 C1235 631 1301 709 1368 788" />
        <path d="M962 -84 C875 15 1023 68 984 150 C937 248 804 280 884 376 C958 465 876 581 1012 656 C1089 698 1159 743 1210 832" />
        <path d="M1119 -55 C1032 33 1231 70 1189 180 C1144 280 1000 297 1089 405 C1162 493 1081 564 1220 594 C1311 617 1360 700 1428 797" />
        <path d="M-90 489 C24 437 93 480 111 563 C132 650 229 649 298 714 C373 785 431 669 557 720 C656 760 669 834 719 900" />
        <path d="M-88 546 C22 490 65 522 82 590 C103 670 212 683 257 731 C343 811 413 706 537 757 C620 792 630 849 661 906" />
      </g>
    </svg>
  );
}
