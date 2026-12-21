import type { CSSProperties, ReactNode } from 'react';
import type { SpeciesId } from '../../shared/species';
import { SPECIES } from '../../shared/species';

const INK = '#1E2A22';
const CREAM = '#FBF3E2';

function G({ children, ...rest }: { children: ReactNode; [key: string]: any }) {
  return (
    <g stroke={INK} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      {children}
    </g>
  );
}

const art: Record<SpeciesId, ReactNode> = {
  goose: (
    <>
      <circle cx="134" cy="108" r="88" fill="#F5F2E6" opacity=".45" />
      <g fill="none" stroke="#7895A2" strokeWidth="5" strokeLinecap="round" opacity=".65">
        <path d="M44 51 Q52 43 60 51 Q68 43 76 51" />
        <path d="M91 34 Q97 28 103 34 Q109 28 115 34" />
        <path d="M172 43 Q177 38 182 43 Q187 38 192 43" />
      </g>
      <G>
        {/* body */}
        <path
          d="M20 230 C29 183 63 158 111 156 C151 155 184 177 197 226 L20 230Z"
          fill="#8D8167"
        />
        <path d="M61 198 C82 181 105 176 130 183 C116 200 92 214 63 220Z" fill="#B3A485" strokeWidth={3} />
        <path d="M93 187 C106 168 126 164 147 170 C136 184 116 191 93 187Z" fill="#C8B998" strokeWidth={3} />
        {/* neck */}
        <path
          d="M94 180 C103 153 126 126 149 107 C158 99 173 96 185 106 L157 151 C141 172 134 198 139 224 L89 226 C89 207 91 193 94 180Z"
          fill="#263F35"
        />
        {/* head */}
        <path
          d="M139 84 C142 56 169 43 193 55 C208 62 214 78 211 93 C207 113 188 125 168 119 C151 114 137 103 139 84Z"
          fill="#263F35"
        />
        {/* white cheek */}
        <path
          d="M170 70 C181 63 199 66 205 79 C209 89 203 103 188 107 C178 110 167 102 164 90 C163 82 165 75 170 70Z"
          fill="#F2E9D6"
          strokeWidth={4}
        />
        {/* bill */}
        <path
          d="M204 86 C215 82 227 89 233 98 C223 105 212 108 202 104Z"
          fill="#D98A3A"
          strokeWidth={4}
        />
        <path d="M204 95 Q217 96 230 98" fill="none" strokeWidth={3} />
        <circle cx="216" cy="90" r="2.2" fill={INK} stroke="none" />
        {/* eye */}
        <circle cx="183" cy="84" r="8.5" fill={INK} strokeWidth={3} />
        <circle cx="180" cy="81" r="2.5" fill={CREAM} stroke="none" />
        {/* neck scarf of light feathers */}
        <path d="M116 142 C111 160 104 176 98 193" fill="none" stroke="#6C8A79" strokeWidth={4} opacity=".8" />
        <path d="M125 158 C119 177 114 195 112 213" fill="none" stroke="#496758" strokeWidth={3} opacity=".9" />
        {/* reed and leaf */}
        <path d="M35 228 C40 205 42 187 40 169" fill="none" stroke="#4D6C52" strokeWidth={4} />
        <path d="M40 193 C26 188 21 178 20 168 C33 169 41 178 40 193Z" fill="#6D8A62" strokeWidth={3} />
        <path d="M40 209 C52 202 61 202 71 205 C63 216 52 219 40 209Z" fill="#6D8A62" strokeWidth={3} />
      </G>
    </>
  ),

  beaver: (
    <>
      <circle cx="111" cy="107" r="93" fill="#FAF2DE" opacity=".45" />
      <G>
        {/* flat tail */}
        <path
          d="M156 170 C184 156 221 166 224 193 C227 215 201 226 174 217 C153 210 145 189 156 170Z"
          fill="#72482C"
        />
        <path
          d="M170 181 L204 197 M168 193 L194 215 M184 171 L218 186 M163 185 L188 219 M182 164 L211 175"
          fill="none"
          stroke="#C69869"
          strokeWidth="3.5"
          opacity=".85"
        />
        {/* ears */}
        <circle cx="66" cy="68" r="18" fill="#7A4D2F" />
        <circle cx="174" cy="68" r="18" fill="#7A4D2F" />
        <circle cx="66" cy="68" r="8" fill="#D2A27B" strokeWidth="3" />
        <circle cx="174" cy="68" r="8" fill="#D2A27B" strokeWidth="3" />
        {/* head */}
        <path
          d="M47 116 C44 77 78 49 121 48 C165 47 198 76 195 116 C193 154 164 183 121 186 C79 188 50 158 47 116Z"
          fill="#A86B3F"
        />
        {/* forehead little fur tufts */}
        <path d="M105 55 Q111 44 120 41 M113 54 Q123 45 132 46" fill="none" strokeWidth="3" opacity=".7" />
        {/* cheeks */}
        <ellipse cx="95" cy="148" rx="45" ry="35" fill="#E9C9A6" strokeWidth="4" />
        <ellipse cx="146" cy="148" rx="44" ry="34" fill="#E9C9A6" strokeWidth="4" />
        {/* eyes */}
        <circle cx="82" cy="104" r="10.5" fill={INK} strokeWidth="3" />
        <circle cx="160" cy="104" r="10.5" fill={INK} strokeWidth="3" />
        <circle cx="78.5" cy="100.5" r="3.2" fill={CREAM} stroke="none" />
        <circle cx="156.5" cy="100.5" r="3.2" fill={CREAM} stroke="none" />
        <path d="M67 87 Q82 80 96 88 M146 88 Q160 80 175 87" fill="none" strokeWidth="3" opacity=".7" />
        {/* nose */}
        <path d="M104 125 Q121 113 138 125 Q135 141 121 145 Q107 141 104 125Z" fill={INK} strokeWidth="3" />
        <path d="M113 125 Q121 121 129 125" fill="none" stroke="#6D5743" strokeWidth="2.5" />
        {/* two front teeth */}
        <rect x="104" y="144" width="17" height="44" rx="6" fill="#E6A044" strokeWidth="4" />
        <rect x="121" y="144" width="17" height="44" rx="6" fill="#E6A044" strokeWidth="4" />
        <path d="M106 155 L118 155 M106 166 L118 166 M106 177 L118 177 M124 155 L136 155 M124 166 L136 166 M124 177 L136 177" fill="none" stroke="#B87625" strokeWidth="2" opacity=".7" />
        {/* whiskers */}
        <g fill="none" strokeWidth="2.2" opacity=".55">
          <path d="M69 140 L32 129 M66 150 L28 150 M70 160 L36 172" />
          <path d="M173 140 L210 129 M176 150 L214 150 M172 160 L206 172" />
        </g>
        {/* little leaf sprig */}
        <path d="M43 57 C35 44 38 32 49 24 C57 36 55 49 43 57Z" fill="#748C5A" strokeWidth="3.5" />
        <path d="M45 60 Q43 50 47 36" fill="none" strokeWidth="2.5" />
      </G>
    </>
  ),

  bowerbird: (
    <>
      <circle cx="132" cy="103" r="88" fill="#F7F3E6" opacity=".42" />
      <g fill="none" stroke="#4472AB" strokeWidth="4.5" strokeLinecap="round" opacity=".75">
        <circle cx="49" cy="53" r="9" fill="#477BB8" />
        <circle cx="75" cy="35" r="5" fill="#5E94CB" />
        <rect x="183" y="44" width="21" height="21" rx="5" transform="rotate(18 183 44)" fill="#4276B3" />
        <circle cx="205" cy="89" r="5.5" fill="#5D93CC" />
        <path d="M177 25 L185 33 M185 25 L177 33" strokeWidth="3.5" />
        <path d="M43 94 L48 101 L43 108 L38 101Z" fill="#5D93CC" stroke="none" />
      </g>
      <G>
        {/* tail */}
        <path d="M71 162 C54 183 40 204 30 222 C57 219 80 205 99 182Z" fill="#283853" />
        <path d="M71 176 L51 211 M83 181 L62 217" fill="none" stroke="#667FA6" strokeWidth="3" opacity=".8" />
        {/* branch */}
        <path d="M15 222 C63 208 126 214 189 196 C204 191 215 184 228 172" fill="none" stroke="#6B523B" strokeWidth="9" />
        <path d="M15 222 C63 208 126 214 189 196 C204 191 215 184 228 172" fill="none" stroke="#BFA27C" strokeWidth="2.5" opacity=".75" />
        {/* feet */}
        <path d="M107 175 L106 198 M106 198 L92 203 M106 198 L108 207 M106 198 L119 201" fill="none" strokeWidth="4" />
        {/* body */}
        <path
          d="M79 153 C68 128 91 99 120 93 C150 86 170 108 164 139 C158 171 128 190 104 183 C91 180 84 168 79 153Z"
          fill="#334569"
        />
        {/* wing */}
        <path
          d="M83 144 C95 121 122 110 146 118 C147 137 131 161 109 168 C95 171 85 160 83 144Z"
          fill="#293957"
        />
        <g fill="none" stroke="#6C87B1" strokeWidth="3.2" opacity=".85">
          <path d="M96 140 Q113 124 139 122" />
          <path d="M101 151 Q119 137 139 134" />
          <path d="M107 160 Q121 148 132 145" />
        </g>
        {/* head */}
        <path
          d="M132 86 C130 60 151 39 177 42 C201 45 212 67 205 90 C199 112 178 123 158 115 C142 109 133 99 132 86Z"
          fill="#354B72"
        />
        {/* throat sheen */}
        <path d="M137 98 C147 112 164 120 180 116 C169 128 148 124 136 111Z" fill="#5E79A2" stroke="none" opacity=".65" />
        {/* beak — holding a blue treasure */}
        <path d="M201 76 C213 73 222 79 226 88 C215 93 205 93 198 89Z" fill="#D2BE8E" strokeWidth="4" />
        <path d="M200 91 C210 94 217 100 221 108 C210 108 202 103 197 97Z" fill="#B6A071" strokeWidth="4" />
        <circle cx="223" cy="106" r="11" fill="#3E77BA" strokeWidth="4" />
        <circle cx="219" cy="102" r="3" fill="#BFDDF8" stroke="none" />
        {/* eye */}
        <circle cx="183" cy="72" r="12" fill="#C3B2E6" strokeWidth="4" />
        <circle cx="186" cy="72" r="6.5" fill={INK} stroke="none" />
        <circle cx="183.5" cy="69" r="2.5" fill={CREAM} stroke="none" />
        {/* crown sheen */}
        <path d="M144 55 Q158 43 179 46" fill="none" stroke="#7D9AC5" strokeWidth="4" opacity=".8" />
        {/* blue berry by foot */}
        <circle cx="143" cy="201" r="7" fill="#3F79BB" strokeWidth="3" />
        <path d="M143 191 Q148 186 153 189" fill="none" stroke="#4E6B41" strokeWidth="3" />
      </G>
    </>
  ),

  woodpecker: (
    <>
      <circle cx="113" cy="108" r="91" fill="#FBF1E4" opacity=".45" />
      <G>
        {/* trunk */}
        <path d="M192 18 C185 69 197 119 189 172 C185 196 186 217 191 238 L236 238 L236 12Z" fill="#77563A" strokeWidth="5" />
        <g fill="none" stroke="#C49A6D" strokeWidth="3" opacity=".75">
          <path d="M209 36 C203 68 213 92 207 119" />
          <path d="M225 68 C220 105 228 136 223 165" />
          <path d="M205 167 C201 185 204 204 208 224" />
          <path d="M222 185 C218 201 221 218 225 232" />
        </g>
        {/* tail */}
        <path d="M75 161 C65 185 56 208 49 226 C73 220 92 204 106 179Z" fill="#22342E" />
        <path d="M77 178 L63 213 M89 180 L74 213" fill="none" stroke="#789587" strokeWidth="3" opacity=".7" />
        {/* legs and claws */}
        <path d="M131 174 L143 191 M147 193 L151 208 M147 193 L171 198 M147 193 L185 192 M88 169 L96 188 M96 189 L80 197 M96 189 L92 203 M96 189 L111 191" fill="none" strokeWidth="4.5" />
        {/* body */}
        <path
          d="M73 145 C60 118 77 89 106 82 C139 74 165 99 164 137 C163 170 138 196 110 192 C89 190 79 169 73 145Z"
          fill="#2A3D35"
        />
        {/* belly */}
        <path d="M83 148 C81 128 101 118 127 121 C138 144 128 170 109 181 C95 187 85 169 83 148Z" fill="#EBDCC1" strokeWidth="4" />
        <g fill="none" stroke="#C8B594" strokeWidth="2.5" opacity=".9">
          <path d="M96 145 Q101 139 109 143" />
          <path d="M112 155 Q118 148 125 152" />
          <path d="M97 162 Q104 155 111 160" />
        </g>
        {/* wing */}
        <path
          d="M75 114 C86 98 108 92 128 100 C132 120 123 143 106 151 C88 150 80 134 75 114Z"
          fill="#39554B"
        />
        <g fill="#EADCC1" stroke="none">
          <circle cx="92" cy="114" r="4.2" />
          <circle cx="108" cy="112" r="4.2" />
          <circle cx="118" cy="124" r="4.2" />
          <circle cx="98" cy="128" r="4.2" />
          <circle cx="108" cy="136" r="4" />
          <circle cx="87" cy="138" r="3.5" />
        </g>
        {/* head */}
        <path
          d="M103 88 C96 63 115 42 143 44 C169 45 185 65 179 89 C174 111 153 121 133 114 C117 109 108 102 103 88Z"
          fill="#2A3E35"
        />
        {/* white cheek */}
        <path
          d="M132 72 C144 66 160 69 168 80 C176 91 173 104 160 110 C146 117 130 111 124 99 C120 88 123 78 132 72Z"
          fill="#F2E8D3"
          strokeWidth="4"
        />
        {/* black eye stripe */}
        <path d="M139 75 C146 80 153 84 170 84" fill="none" strokeWidth="5" />
        {/* red crest */}
        <path
          d="M112 64 C101 51 100 31 111 19 C114 34 125 30 133 20 C137 34 152 30 158 22 C158 40 151 53 142 59 C130 64 119 64 112 64Z"
          fill="#C54832"
          strokeWidth="4.5"
        />
        <path d="M118 49 Q128 44 139 43" fill="none" stroke="#F3A780" strokeWidth="3" opacity=".85" />
        {/* eye */}
        <circle cx="143" cy="84" r="7.5" fill={INK} strokeWidth="2.5" />
        <circle cx="141" cy="81.5" r="2.3" fill={CREAM} stroke="none" />
        {/* beak */}
        <path d="M176 82 C193 79 211 82 226 88 C210 91 192 97 173 98 C178 93 179 87 176 82Z" fill="#4C4C40" strokeWidth="4" />
        <path d="M181 86 L213 87" fill="none" stroke="#9B9A82" strokeWidth="2.3" opacity=".8" />
        {/* tiny wood chips */}
        <path d="M179 111 L186 115 M172 118 L177 125 M193 102 L197 111" fill="none" stroke="#C54832" strokeWidth="3.5" />
        {/* hidden little beetle */}
        <ellipse cx="214" cy="132" rx="6" ry="8" fill="#D0A349" strokeWidth="3" transform="rotate(-24 214 132)" />
        <path d="M209 131 L218 132 M211 123 L207 118 M217 123 L222 119" fill="none" strokeWidth="2.3" />
      </G>
    </>
  ),

  owl: (
    <>
      <circle cx="120" cy="119" r="96" fill="#F6EFE2" opacity=".25" />
      <g fill="#FBF2DC" opacity=".9">
        <path d="M191 33 C185 45 191 55 202 57 C193 63 180 57 180 45 C180 39 185 34 191 33Z" />
        <circle cx="48" cy="50" r="3" />
        <circle cx="68" cy="35" r="2" />
        <path d="M57 86 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2 l6 -2Z" />
      </g>
      <G>
        {/* branch */}
        <path d="M16 222 C70 211 153 216 224 208" fill="none" stroke="#6E5339" strokeWidth="10" />
        <path d="M16 222 C70 211 153 216 224 208" fill="none" stroke="#B3936B" strokeWidth="2.5" opacity=".7" />
        {/* ear tufts */}
        <path d="M64 67 C51 50 47 33 49 16 C65 25 82 38 93 56Z" fill="#66527A" />
        <path d="M176 67 C189 50 193 33 191 16 C175 25 158 38 147 56Z" fill="#66527A" />
        {/* body */}
        <path
          d="M62 136 C61 95 91 68 120 68 C151 68 180 96 179 137 C179 181 153 210 120 210 C87 210 62 181 62 136Z"
          fill="#5D4B70"
        />
        {/* chest */}
        <path
          d="M85 134 C96 119 143 119 155 134 C162 165 148 194 120 199 C92 194 78 165 85 134Z"
          fill="#EBDCC3"
          strokeWidth="4"
        />
        <g fill="none" stroke="#C9B18F" strokeWidth="3" opacity=".9">
          <path d="M99 152 Q105 146 112 152 M118 158 Q125 151 132 158 M136 153 Q143 147 149 153 M103 172 Q110 166 117 172 M122 177 Q130 170 138 177" />
        </g>
        {/* wings */}
        <path d="M69 122 C55 140 59 174 83 192 C84 168 86 148 93 134 C84 137 75 132 69 122Z" fill="#4C3D5E" />
        <path d="M171 122 C185 140 181 174 157 192 C156 168 154 148 147 134 C156 137 165 132 171 122Z" fill="#4C3D5E" />
        <g fill="none" stroke="#8D79A4" strokeWidth="3" opacity=".6">
          <path d="M66 153 Q70 172 81 182 M174 153 Q170 172 159 182" />
        </g>
        {/* facial discs */}
        <path
          d="M120 70 C88 65 65 88 66 114 C67 141 90 160 120 155 C150 160 173 141 174 114 C175 88 152 65 120 70Z"
          fill="#F2E5CE"
          strokeWidth="4"
        />
        <path d="M120 71 C112 82 108 96 111 112 C115 130 120 139 120 152 C120 139 125 130 129 112 C132 96 128 82 120 71Z" fill="#F8F0DF" stroke="none" />
        {/* eyes */}
        <circle cx="91" cy="108" r="24" fill="#D5A042" strokeWidth="4" />
        <circle cx="149" cy="108" r="24" fill="#D5A042" strokeWidth="4" />
        <circle cx="91" cy="108" r="11" fill={INK} stroke="none" />
        <circle cx="149" cy="108" r="11" fill={INK} stroke="none" />
        <circle cx="86" cy="102" r="4" fill={CREAM} stroke="none" />
        <circle cx="144" cy="102" r="4" fill={CREAM} stroke="none" />
        {/* brows */}
        <path d="M64 89 Q89 75 112 93 M176 89 Q151 75 128 93" fill="none" strokeWidth="6" />
        {/* beak */}
        <path d="M120 110 C127 118 132 125 128 134 C124 140 117 140 112 134 C108 125 114 118 120 110Z" fill="#DEA344" strokeWidth="4" />
        {/* talons */}
        <g fill="none" stroke="#D5A042" strokeWidth="4.5">
          <path d="M100 205 L98 217 L88 222 M98 217 L102 225 M109 207 L108 220 L116 224" />
          <path d="M140 205 L142 217 L152 222 M142 217 L138 225 M131 207 L132 220 L124 224" />
        </g>
      </G>
    </>
  ),

  crow: (
    <>
      <circle cx="121" cy="111" r="92" fill="#F4F1E4" opacity=".38" />
      <g fill="none" stroke="#8DA594" strokeWidth="4" opacity=".65" strokeLinecap="round">
        <path d="M41 46 Q61 32 82 46 Q102 32 122 46" />
        <path d="M42 61 Q61 48 81 61" opacity=".6" />
      </g>
      <g fill="#D6AA56">
        <path d="M52 100 l3 8 l8 3 l-8 3 l-3 8 l-3 -8 l-8 -3 l8 -3Z" />
        <circle cx="215" cy="66" r="3.5" />
        <circle cx="196" cy="41" r="2.4" />
      </g>
      <G>
        {/* branch */}
        <path d="M21 219 C72 207 150 217 221 200" fill="none" stroke="#6D543B" strokeWidth="9" />
        <path d="M21 219 C72 207 150 217 221 200" fill="none" stroke="#B19269" strokeWidth="2.3" opacity=".7" />
        {/* tail */}
        <path d="M67 164 C47 183 33 199 20 214 C47 217 79 204 105 175Z" fill="#20302C" />
        <path d="M57 186 L38 207 M73 187 L51 212 M88 182 L67 208" fill="none" stroke="#5F7D73" strokeWidth="3" opacity=".7" />
        {/* legs */}
        <path d="M112 179 L117 199 M117 199 L102 207 M117 199 L117 212 M142 179 L147 198 M147 198 L134 205 M147 198 L160 202" fill="none" strokeWidth="4.5" />
        {/* body */}
        <path
          d="M72 147 C63 120 85 92 117 87 C149 81 172 103 169 136 C166 168 139 195 109 187 C89 182 77 168 72 147Z"
          fill="#253832"
        />
        {/* wing with feather sheen */}
        <path
          d="M79 145 C86 119 110 106 141 113 C147 132 136 158 111 170 C94 172 82 162 79 145Z"
          fill="#1D2C29"
        />
        <g fill="none" stroke="#54766C" strokeWidth="3.3" opacity=".85">
          <path d="M91 145 Q109 126 139 120" />
          <path d="M95 155 Q113 139 143 132" />
          <path d="M102 164 Q118 151 139 145" />
        </g>
        {/* head */}
        <path
          d="M129 82 C128 56 150 36 177 39 C202 42 217 65 207 89 C199 111 177 123 155 114 C140 108 131 98 129 82Z"
          fill="#223530"
        />
        {/* iridescent crown */}
        <path d="M142 54 Q163 40 187 48" fill="none" stroke="#5D8178" strokeWidth="4.5" opacity=".8" />
        <path d="M142 113 C152 128 176 126 190 112" fill="none" stroke="#486A60" strokeWidth="3.5" opacity=".65" />
        {/* beak */}
        <path
          d="M199 75 C211 76 224 83 232 92 C218 94 207 98 196 97 C188 95 188 83 199 75Z"
          fill="#3C4C44"
          strokeWidth="4.5"
        />
        <path d="M200 86 Q215 87 227 91" fill="none" stroke="#8CA096" strokeWidth="2.5" opacity=".75" />
        {/* eye */}
        <circle cx="180" cy="71" r="11" fill="#E4D9BF" strokeWidth="3.5" />
        <circle cx="183" cy="72" r="5.7" fill={INK} stroke="none" />
        <circle cx="181" cy="69.5" r="2" fill={CREAM} stroke="none" />
        {/* a little golden spark by the beak — curiosity */}
        <g fill="none" stroke="#C79B49" strokeWidth="3.2" strokeLinecap="round">
          <path d="M224 118 L231 125 M228 114 L226 121 M217 119 L223 119" />
        </g>
        {/* feather tuft */}
        <path d="M148 110 Q158 124 172 129 M137 106 Q142 120 151 128" fill="none" stroke="#4E7067" strokeWidth="3" opacity=".7" />
      </G>
    </>
  ),

  bee: (
    <>
      <circle cx="120" cy="121" r="94" fill="#FBF4DA" opacity=".5" />
      <g fill="none" stroke="#CFA64D" strokeWidth="3.5" opacity=".65">
        <path d="M36 55 L50 47 L64 55 L64 71 L50 79 L36 71Z" />
        <path d="M185 173 L199 165 L213 173 L213 189 L199 197 L185 189Z" />
        <path d="M31 173 L41 167 L51 173 L51 185 L41 191 L31 185Z" />
        <path d="M187 49 L197 43 L207 49 L207 61 L197 67 L187 61Z" />
      </g>
      <G>
        {/* wings behind */}
        <path
          d="M108 104 C89 76 54 49 33 63 C14 77 42 112 88 121 C97 122 104 116 108 104Z"
          fill="#F2F5EA"
          opacity=".96"
          strokeWidth="4"
        />
        <path
          d="M132 104 C151 76 186 49 207 63 C226 77 198 112 152 121 C143 122 136 116 132 104Z"
          fill="#F2F5EA"
          opacity=".96"
          strokeWidth="4"
        />
        <g fill="none" stroke="#8CA8A0" strokeWidth="2.6" opacity=".75">
          <path d="M98 110 Q73 85 45 72 M92 113 Q68 99 43 95 M97 115 Q69 112 45 108" />
          <path d="M142 110 Q167 85 195 72 M148 113 Q172 99 197 95 M143 115 Q171 112 195 108" />
        </g>
        {/* legs */}
        <g fill="none" strokeWidth="4">
          <path d="M86 112 Q71 107 63 116 Q61 121 68 123" />
          <path d="M84 136 Q68 139 61 151" />
          <path d="M90 173 Q79 185 70 186" />
          <path d="M154 112 Q169 107 177 116 Q179 121 172 123" />
          <path d="M156 136 Q172 139 179 151" />
          <path d="M150 173 Q161 185 170 186" />
        </g>
        {/* abdomen */}
        <path
          d="M120 128 C153 128 168 155 163 185 C159 211 142 226 120 226 C98 226 81 211 77 185 C72 155 87 128 120 128Z"
          fill="#DBA73D"
        />
        {/* stripes */}
        <path d="M81 158 C98 169 142 169 160 157 L164 176 C143 190 97 190 78 175Z" fill="#2A352B" stroke="none" />
        <path d="M82 193 C101 205 139 205 158 193 L150 213 C134 224 104 224 90 212Z" fill="#2A352B" stroke="none" />
        {/* thorax */}
        <path
          d="M92 104 C92 85 104 74 120 74 C136 74 148 85 148 104 C148 122 136 132 120 132 C104 132 92 122 92 104Z"
          fill="#C6922F"
        />
        <path d="M104 93 Q112 85 123 85 Q136 86 142 96" fill="none" stroke="#F1CD7B" strokeWidth="3" opacity=".7" />
        {/* little hair tufts */}
        <path d="M95 108 L85 112 M98 118 L88 124 M145 108 L155 112 M142 118 L152 124" fill="none" strokeWidth="3" />
        {/* head */}
        <circle cx="120" cy="68" r="25" fill="#B67F28" />
        {/* antennae */}
        <path d="M110 46 C104 33 95 24 85 29 M130 46 C136 33 145 24 155 29" fill="none" strokeWidth="4.5" />
        <circle cx="84" cy="29" r="5.5" fill="#D9A53C" strokeWidth="3.5" />
        <circle cx="156" cy="29" r="5.5" fill="#D9A53C" strokeWidth="3.5" />
        {/* eyes */}
        <ellipse cx="109" cy="65" rx="7" ry="9.5" fill={INK} strokeWidth="2.5" />
        <ellipse cx="131" cy="65" rx="7" ry="9.5" fill={INK} strokeWidth="2.5" />
        <circle cx="107" cy="61.5" r="2.3" fill={CREAM} stroke="none" />
        <circle cx="129" cy="61.5" r="2.3" fill={CREAM} stroke="none" />
        {/* tiny smile */}
        <path d="M113 80 Q120 85 127 80" fill="none" strokeWidth="3" />
        {/* stinger */}
        <path d="M111 225 L120 236 L129 225Z" fill="#3A3526" strokeWidth="3" />
        {/* pollen dots */}
        <circle cx="66" cy="148" r="5.5" fill="#E3B249" stroke="none" />
        <circle cx="187" cy="114" r="4" fill="#E3B249" stroke="none" />
        <circle cx="203" cy="138" r="3" fill="#E3B249" stroke="none" />
        <circle cx="44" cy="212" r="3.5" fill="#E3B249" stroke="none" />
      </G>
    </>
  ),

  squirrel: (
    <>
      <circle cx="123" cy="111" r="92" fill="#FAF2E2" opacity=".42" />
      <g fill="#C79355">
        <path d="M47 53 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2 l6 -2Z" />
        <circle cx="203" cy="159" r="3.5" />
        <circle cx="65" cy="32" r="2.3" />
      </g>
      <G>
        {/* big curling tail */}
        <path
          d="M139 208 C172 220 214 198 223 161 C233 120 218 68 184 55 C158 45 137 64 142 89 C145 108 167 118 181 103 C184 118 180 148 164 165 C150 180 133 194 139 208Z"
          fill="#985B39"
        />
        <path
          d="M166 193 C192 172 205 145 205 113 C205 91 195 72 178 67 C160 62 150 74 155 89 C163 107 184 105 189 92 M187 156 C196 142 201 124 199 106"
          fill="none"
          stroke="#D39A70"
          strokeWidth="4"
          opacity=".85"
        />
        <path d="M177 69 Q170 80 176 92 M190 106 Q192 120 187 134" fill="none" stroke="#E3B38C" strokeWidth="2.8" opacity=".7" />
        {/* tail wisps */}
        <path d="M220 139 L229 133 M224 155 L233 155 M215 175 L224 180" fill="none" stroke="#985B39" strokeWidth="4" />
        {/* hind foot */}
        <path d="M125 205 C139 198 157 202 163 215 C156 225 137 226 126 218Z" fill="#8D5535" strokeWidth="4" />
        {/* body */}
        <path
          d="M72 149 C69 119 91 96 120 99 C151 102 172 130 165 162 C158 191 132 207 104 199 C84 192 76 173 72 149Z"
          fill="#B56A3E"
        />
        {/* belly */}
        <path
          d="M82 149 C81 125 98 117 115 124 C127 146 118 177 103 187 C90 181 85 168 82 149Z"
          fill="#EFD9BC"
          strokeWidth="4"
        />
        {/* head */}
        <path
          d="M54 100 C49 69 72 45 99 47 C129 48 148 70 143 99 C138 127 114 143 90 136 C70 131 57 119 54 100Z"
          fill="#B56A3E"
        />
        {/* ear tufts */}
        <path d="M64 65 C54 47 57 29 63 20 C75 27 86 37 91 50Z" fill="#B56A3E" />
        <path d="M111 50 C123 32 138 24 151 25 C148 42 142 57 133 68Z" fill="#B56A3E" />
        <path d="M68 52 C64 41 65 34 67 30 C73 36 78 43 81 51Z" fill="#E4BA97" stroke="none" />
        <path d="M120 51 C129 40 138 34 144 33 C142 43 138 53 133 60Z" fill="#E4BA97" stroke="none" />
        {/* cream face */}
        <ellipse cx="82" cy="108" rx="25" ry="22" fill="#EFD9BC" strokeWidth="4" />
        <path d="M100 90 Q117 88 130 102" fill="none" stroke="#E9BD94" strokeWidth="5" opacity=".8" />
        {/* eye */}
        <circle cx="94" cy="85" r="11" fill={INK} strokeWidth="3" />
        <circle cx="91" cy="81.5" r="3.2" fill={CREAM} stroke="none" />
        <path d="M83 70 Q95 64 107 71" fill="none" strokeWidth="3" opacity=".65" />
        {/* nose and mouth */}
        <path d="M56 102 Q63 97 70 102 Q69 111 63 115 Q57 111 56 102Z" fill={INK} strokeWidth="3" />
        <path d="M63 115 Q64 123 72 123 M63 115 Q61 124 53 122" fill="none" strokeWidth="3.2" />
        {/* whiskers */}
        <path d="M48 108 L25 102 M47 115 L25 118 M72 123 L54 136" fill="none" strokeWidth="2" opacity=".5" />
        {/* little paws + acorn */}
        <path d="M68 139 C79 133 91 139 95 152 C95 163 88 170 79 168 C71 166 65 156 65 149Z" fill="#B56A3E" strokeWidth="4" />
        <ellipse cx="76" cy="178" rx="16" ry="19" fill="#D8A86B" strokeWidth="4" />
        <path d="M61 168 C65 160 86 159 92 167 C91 174 84 177 77 177 C68 177 63 174 61 168Z" fill="#6E482E" strokeWidth="4" />
        <path d="M77 160 Q77 151 83 147" fill="none" strokeWidth="3.5" />
        <path d="M78 172 Q83 173 88 172" fill="none" stroke="#B88A52" strokeWidth="2.3" opacity=".8" />
        {/* grass */}
        <path d="M33 231 Q38 215 33 204 M46 231 Q52 218 53 209" fill="none" stroke="#748B64" strokeWidth="4" />
        <path d="M40 231 Q36 218 24 213 M42 230 Q50 219 63 217" fill="none" stroke="#748B64" strokeWidth="4" />
      </G>
    </>
  ),

  fox: (
    <>
      <circle cx="120" cy="110" r="92" fill="#FAF2DE" opacity=".48" />
      <g fill="#D5A05A">
        <path d="M36 62 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2 l6 -2Z" />
        <circle cx="207" cy="82" r="3.5" />
        <circle cx="204" cy="58" r="2.2" />
      </g>
      <G>
        {/* big brush tail */}
        <path
          d="M144 217 C176 231 216 207 224 169 C229 142 212 122 192 130 C176 136 178 151 193 155 C208 159 208 181 188 194 C173 204 157 201 143 191Z"
          fill="#C3693B"
        />
        <path d="M218 157 C216 139 204 128 192 131 C205 136 212 146 211 160Z" fill="#F3DEC8" stroke="none" />
        <path d="M215 187 C207 201 190 211 172 216" fill="none" stroke="#E7A477" strokeWidth="3.5" opacity=".8" />
        {/* ears */}
        <path d="M68 95 C57 73 53 45 58 27 C77 39 96 56 105 75Z" fill="#C3693B" />
        <path d="M137 75 C150 55 168 39 188 29 C190 53 183 78 174 97Z" fill="#C3693B" />
        <path d="M73 74 C69 59 68 47 70 40 C80 47 88 57 93 67Z" fill="#F0C6A9" stroke="none" />
        <path d="M148 67 C157 57 168 50 177 45 C178 58 173 73 166 86Z" fill="#F0C6A9" stroke="none" />
        {/* body */}
        <path d="M45 229 C48 188 78 164 121 164 C162 164 194 188 197 229Z" fill="#C3693B" />
        <path d="M86 229 C88 199 103 181 121 181 C140 181 155 198 157 229Z" fill="#F3DEC8" strokeWidth="4" />
        {/* head */}
        <path
          d="M64 112 C63 85 88 60 121 59 C154 60 178 85 177 113 C176 143 153 164 121 166 C89 164 65 143 64 112Z"
          fill="#C3693B"
        />
        {/* white mask and cheeks */}
        <path d="M65 119 C70 145 94 162 121 166 L121 123 C103 130 83 127 65 119Z" fill="#F7E8D6" strokeWidth="4" />
        <path d="M177 119 C172 145 148 162 121 166 L121 123 C139 130 159 127 177 119Z" fill="#F7E8D6" strokeWidth="4" />
        <path d="M107 73 Q116 61 128 59 M118 70 Q126 63 137 64" fill="none" stroke="#E7A477" strokeWidth="3" opacity=".8" />
        {/* eyes */}
        <circle cx="95" cy="106" r="8.5" fill={INK} strokeWidth="3" />
        <circle cx="147" cy="106" r="8.5" fill={INK} strokeWidth="3" />
        <circle cx="92" cy="103" r="2.6" fill={CREAM} stroke="none" />
        <circle cx="144" cy="103" r="2.6" fill={CREAM} stroke="none" />
        <path d="M82 92 Q95 86 107 92 M134 92 Q147 86 160 92" fill="none" strokeWidth="2.8" opacity=".65" />
        {/* nose and mouth */}
        <path d="M112 126 Q121 121 130 126 Q130 135 121 140 Q112 135 112 126Z" fill={INK} strokeWidth="3" />
        <path d="M117 127 Q121 125 125 127" fill="none" stroke="#6D5743" strokeWidth="2.2" />
        <path d="M121 140 Q121 148 113 150 M121 140 Q122 148 130 150" fill="none" strokeWidth="3.1" />
        {/* whiskers and little paws */}
        <path d="M86 139 L57 133 M86 145 L58 149 M156 139 L183 133 M156 145 L182 149" fill="none" strokeWidth="2.1" opacity=".5" />
        <path d="M63 164 Q43 160 34 148 Q53 152 68 155Z" fill="#758B61" strokeWidth="3.5" />
        <path d="M67 164 Q52 176 37 183 Q46 168 57 160Z" fill="#758B61" strokeWidth="3.5" />
      </G>
    </>
  ),

  hare: (
    <>
      <circle cx="121" cy="112" r="92" fill="#FAF3E3" opacity=".46" />
      <g fill="#C4A06F">
        <circle cx="40" cy="79" r="4" />
        <circle cx="210" cy="128" r="2.7" />
        <path d="M201 52 l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2 l5 -2Z" />
      </g>
      <G>
        {/* long ears */}
        <path d="M92 94 C70 68 58 28 67 10 C84 2 104 36 112 82Z" fill="#B99B72" />
        <path d="M130 83 C137 45 151 11 170 8 C185 14 179 49 160 88Z" fill="#B99B72" />
        <path d="M87 72 C77 54 71 30 74 22 C83 22 93 45 100 69Z" fill="#E8CBB0" stroke="none" />
        <path d="M142 73 C150 44 158 26 167 23 C174 29 170 51 158 72Z" fill="#E8CBB0" stroke="none" />
        {/* body */}
        <path d="M48 229 C50 190 78 165 121 165 C164 165 192 191 194 229Z" fill="#B99B72" />
        <path d="M86 229 C86 201 101 184 121 184 C141 184 156 201 157 229Z" fill="#F0E4D3" strokeWidth="4" />
        {/* head */}
        <path
          d="M64 126 C62 94 86 74 121 74 C156 74 181 94 178 127 C176 153 153 168 121 168 C89 168 66 153 64 126Z"
          fill="#C4A77E"
        />
        <path d="M104 84 Q113 77 122 78 M118 80 Q126 75 135 80" fill="none" stroke="#E4CAA3" strokeWidth="3" opacity=".85" />
        {/* soft cheeks */}
        <path d="M84 142 C98 153 145 153 160 142 C157 158 142 167 122 167 C102 167 87 158 84 142Z" fill="#F4E7D4" strokeWidth="4" />
        {/* eyes */}
        <circle cx="96" cy="120" r="8" fill={INK} strokeWidth="3" />
        <circle cx="147" cy="120" r="8" fill={INK} strokeWidth="3" />
        <circle cx="93" cy="117" r="2.5" fill={CREAM} stroke="none" />
        <circle cx="144" cy="117" r="2.5" fill={CREAM} stroke="none" />
        <path d="M85 108 Q96 104 107 108 M136 108 Q147 104 158 108" fill="none" strokeWidth="2.6" opacity=".6" />
        {/* nose and mouth */}
        <path d="M115 139 Q121 136 127 139 Q126 146 121 147 Q116 146 115 139Z" fill={INK} strokeWidth="3" />
        <path d="M121 147 Q121 154 114 155 M121 147 Q122 154 128 155" fill="none" strokeWidth="3" />
        <path d="M117 151 L117 158 L120 158 L120 151Z M122 151 L122 158 L125 158 L125 151Z" fill={CREAM} strokeWidth="2" />
        {/* whiskers */}
        <path d="M88 143 L59 137 M88 149 L58 153 M153 143 L181 137 M153 149 L182 153" fill="none" strokeWidth="2.1" opacity=".5" />
        {/* a little wildflower */}
        <path d="M174 223 Q169 203 176 185" fill="none" stroke="#6F895E" strokeWidth="4" />
        <path d="M174 207 Q188 202 194 190 Q180 191 172 199Z" fill="#7A9467" strokeWidth="3.5" />
        <circle cx="176" cy="180" r="6" fill="#D8A95B" strokeWidth="3" />
        <circle cx="167" cy="186" r="5" fill="#F1D69E" strokeWidth="3" />
        <circle cx="183" cy="187" r="5" fill="#F1D69E" strokeWidth="3" />
      </G>
    </>
  ),

  hedgehog: (
    <>
      <circle cx="120" cy="123" r="88" fill="#FAF2DE" opacity=".38" />
      <g fill="#C99A65">
        <circle cx="42" cy="55" r="3.5" />
        <circle cx="204" cy="70" r="2.4" />
        <path d="M35 102 l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2 l5 -2Z" />
      </g>
      <G>
        {/* coat of spikes */}
        <path
          d="M24 167 L48 150 L40 138 L50 128 L27 108 L57 108 L57 94 L71 91 L64 62 L88 78 L96 67 L109 72 L120 44 L131 72 L144 67 L152 78 L176 62 L169 91 L183 94 L183 108 L213 108 L190 128 L200 138 L192 150 L186 196 L174 224 L64 224 L52 196Z"
          fill="#8F6B50"
        />
        <g fill="none" stroke="#C39B78" strokeWidth="3.2" strokeLinecap="round" opacity=".8">
          <path d="M67 123 Q74 111 86 105 M102 89 Q109 78 120 75 M145 88 Q156 96 162 108 M174 127 Q183 137 185 150" />
          <path d="M56 158 Q59 149 64 143 M194 162 Q190 151 187 147" />
        </g>
        {/* feet */}
        <ellipse cx="83" cy="222" rx="20" ry="10" fill="#6E4D3A" strokeWidth="4" />
        <ellipse cx="157" cy="222" rx="20" ry="10" fill="#6E4D3A" strokeWidth="4" />
        {/* soft face */}
        <path
          d="M68 161 C70 137 91 121 121 122 C151 120 172 139 173 163 C174 190 151 207 121 207 C91 207 68 189 68 161Z"
          fill="#F2DDC3"
          strokeWidth="4"
        />
        <path d="M101 137 Q112 128 124 132 M118 135 Q128 130 139 138" fill="none" stroke="#D5B291" strokeWidth="3" opacity=".8" />
        {/* rosy cheeks */}
        <ellipse cx="88" cy="180" rx="10" ry="6" fill="#E3A58E" stroke="none" opacity=".55" />
        <ellipse cx="154" cy="180" rx="10" ry="6" fill="#E3A58E" stroke="none" opacity=".55" />
        {/* eyes */}
        <circle cx="99" cy="159" r="7.5" fill={INK} strokeWidth="3" />
        <circle cx="144" cy="159" r="7.5" fill={INK} strokeWidth="3" />
        <circle cx="96.5" cy="156.5" r="2.4" fill={CREAM} stroke="none" />
        <circle cx="141.5" cy="156.5" r="2.4" fill={CREAM} stroke="none" />
        <path d="M88 150 Q99 146 110 150 M133 150 Q144 146 155 150" fill="none" strokeWidth="2.4" opacity=".55" />
        {/* nose and smile */}
        <path d="M113 173 Q121 168 129 173 Q128 183 121 187 Q114 183 113 173Z" fill={INK} strokeWidth="3" />
        <path d="M117 174 Q121 172 125 174" fill="none" stroke="#6D5743" strokeWidth="2" />
        <path d="M121 187 Q121 194 112 195 M121 187 Q122 194 131 195" fill="none" strokeWidth="3" />
        {/* a mushroom beside it */}
        <path d="M188 224 Q182 207 190 193 Q198 202 201 224Z" fill="#F0DFC5" strokeWidth="3.5" />
        <path d="M167 197 Q171 174 195 172 Q215 176 221 197 Q194 206 167 197Z" fill="#B35C48" strokeWidth="4" />
        <circle cx="184" cy="187" r="4" fill="#F3DCC9" stroke="none" />
        <circle cx="202" cy="192" r="3" fill="#F3DCC9" stroke="none" />
        <path d="M54 225 Q58 214 55 204 M64 225 Q70 215 72 207" fill="none" stroke="#748B64" strokeWidth="3.5" />
      </G>
    </>
  ),

  otter: (
    <>
      <circle cx="120" cy="110" r="92" fill="#EAF3E9" opacity=".6" />
      <g fill="none" stroke="#79A4A7" strokeWidth="3.5" strokeLinecap="round" opacity=".75">
        <path d="M25 84 Q38 76 51 84 Q64 92 77 84" />
        <path d="M174 48 Q186 40 198 48 Q210 56 222 48" />
        <path d="M25 208 Q40 198 55 208 Q70 218 85 208" />
      </g>
      <g fill="#A7CAC7">
        <circle cx="201" cy="152" r="5" />
        <circle cx="214" cy="132" r="3" />
        <circle cx="44" cy="48" r="3" />
      </g>
      <G>
        {/* body */}
        <path d="M50 229 C52 187 80 158 121 158 C162 158 190 187 192 229Z" fill="#916F55" />
        <path d="M84 229 C85 197 100 177 121 177 C143 177 158 197 159 229Z" fill="#E9CFB2" strokeWidth="4" />
        {/* little ears */}
        <circle cx="67" cy="86" r="15" fill="#7B5C47" />
        <circle cx="175" cy="86" r="15" fill="#7B5C47" />
        <circle cx="67" cy="86" r="6" fill="#BE987B" strokeWidth="3" />
        <circle cx="175" cy="86" r="6" fill="#BE987B" strokeWidth="3" />
        {/* head */}
        <path
          d="M58 116 C56 85 83 60 121 60 C159 60 185 84 183 118 C182 151 158 174 121 175 C84 174 60 150 58 116Z"
          fill="#9A7658"
        />
        <path d="M102 77 Q113 66 126 66 M119 72 Q131 66 143 72" fill="none" stroke="#C39B7B" strokeWidth="3" opacity=".8" />
        {/* cream face */}
        <path
          d="M73 128 C78 102 98 90 121 90 C144 90 165 102 170 128 C173 149 150 164 121 164 C92 164 70 149 73 128Z"
          fill="#ECD4B7"
          strokeWidth="4"
        />
        {/* eyes */}
        <circle cx="96" cy="115" r="8.5" fill={INK} strokeWidth="3" />
        <circle cx="146" cy="115" r="8.5" fill={INK} strokeWidth="3" />
        <circle cx="93" cy="112" r="2.5" fill={CREAM} stroke="none" />
        <circle cx="143" cy="112" r="2.5" fill={CREAM} stroke="none" />
        <path d="M84 103 Q96 98 108 103 M134 103 Q146 98 158 103" fill="none" strokeWidth="2.5" opacity=".6" />
        {/* nose and mouth */}
        <path d="M112 130 Q121 125 130 130 Q129 139 121 142 Q113 139 112 130Z" fill={INK} strokeWidth="3" />
        <path d="M117 131 Q121 129 125 131" fill="none" stroke="#6D5743" strokeWidth="2" />
        <path d="M121 142 Q121 150 113 152 M121 142 Q122 150 129 152" fill="none" strokeWidth="3" />
        {/* whiskers */}
        <path d="M89 139 L58 134 M89 145 L59 150 M153 139 L184 134 M153 145 L183 150" fill="none" strokeWidth="2.1" opacity=".55" />
        {/* paws and river stone */}
        <ellipse cx="121" cy="205" rx="29" ry="22" fill="#DEC08F" strokeWidth="4" />
        <path
          d="M92 205 C99 187 126 185 143 198 C152 209 139 221 124 221 C110 222 103 213 111 204 C119 194 132 202 128 211"
          fill="none"
          stroke="#9D744B"
          strokeWidth="3"
        />
        <path d="M109 188 Q123 191 137 203" fill="none" stroke="#F0DDB8" strokeWidth="2.5" opacity=".8" />
        <path d="M75 206 C84 197 95 200 97 210 C96 219 86 223 77 219Z" fill="#9A7658" strokeWidth="4" />
        <path d="M167 206 C158 197 147 200 145 210 C146 219 156 223 165 219Z" fill="#9A7658" strokeWidth="4" />
        <path d="M80 212 L86 215 M88 214 L93 213 M162 212 L156 215 M154 214 L149 213" fill="none" strokeWidth="2.2" opacity=".65" />
      </G>
    </>
  ),
};

interface AnimalPortraitProps {
  species: SpeciesId;
  size?: number;
  className?: string;
  decorative?: boolean;
}

export function AnimalPortrait({ species, size = 96, className = '', decorative = false }: AnimalPortraitProps) {
  const style = {
    width: size,
    height: size,
    '--portrait-accent': SPECIES[species].accent,
    '--portrait-soft': SPECIES[species].soft,
  } as CSSProperties;
  return (
    <span className={`animal-portrait ${className}`} style={style} aria-hidden={decorative ? true : undefined}>
      <svg viewBox="0 0 240 240" role="img" aria-label={`${SPECIES[species].callName}的画像`}>
        {art[species]}
      </svg>
    </span>
  );
}

export function AnimalGlyph({ species, size = 28 }: { species: SpeciesId; size?: number }) {
  const style = {
    width: size,
    height: size,
    '--portrait-accent': SPECIES[species].accent,
    '--portrait-soft': SPECIES[species].soft,
  } as CSSProperties;
  return (
    <span className="animal-glyph" style={style} aria-hidden="true">
      <svg viewBox="0 0 240 240">{art[species]}</svg>
    </span>
  );
}
