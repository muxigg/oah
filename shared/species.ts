export type SpeciesId =
  | 'goose'
  | 'beaver'
  | 'bowerbird'
  | 'woodpecker'
  | 'owl'
  | 'crow'
  | 'bee'
  | 'squirrel';

export interface SpeciesMeta {
  id: SpeciesId;
  callName: string;
  latin: string;
  accent: string;
  soft: string;
  fieldNote: string;
}

export const SPECIES_ORDER: SpeciesId[] = [
  'goose',
  'beaver',
  'bowerbird',
  'woodpecker',
  'owl',
  'crow',
  'bee',
  'squirrel',
];

export const SPECIES: Record<SpeciesId, SpeciesMeta> = {
  goose: {
    id: 'goose',
    callName: '大雁',
    latin: 'Anser sp.',
    accent: '#4F7183',
    soft: '#DDE9EA',
    fieldNote: '雁阵轮换领航，没有哪一只永远在前面。',
  },
  beaver: {
    id: 'beaver',
    callName: '河狸',
    latin: 'Castor sp.',
    accent: '#9A5B2E',
    soft: '#F0DCC5',
    fieldNote: '自然的工程师，用树枝和耐心改变河流。',
  },
  bowerbird: {
    id: 'bowerbird',
    callName: '园丁鸟',
    latin: 'Ptilonorhynchus violaceus',
    accent: '#355D8E',
    soft: '#DDE6F1',
    fieldNote: '搭建求偶亭，再用蓝色宝贝认真布置。',
  },
  woodpecker: {
    id: 'woodpecker',
    callName: '啄木鸟',
    latin: 'Picidae',
    accent: '#A74833',
    soft: '#F3DDD2',
    fieldNote: '敲一敲树皮，把躲在里面的虫子找出来。',
  },
  owl: {
    id: 'owl',
    callName: '猫头鹰',
    latin: 'Strigiformes',
    accent: '#65527A',
    soft: '#E8E0EE',
    fieldNote: '在夜里睁大眼睛，看清别人漏掉的角落。',
  },
  crow: {
    id: 'crow',
    callName: '乌鸦',
    latin: 'Corvus sp.',
    accent: '#3D5552',
    soft: '#DCE6E0',
    fieldNote: '会使用工具，也会把问题的答案翻出来。',
  },
  bee: {
    id: 'bee',
    callName: '蜜蜂',
    latin: 'Apis sp.',
    accent: '#A8781F',
    soft: '#F5E7BD',
    fieldNote: '每一格蜂巢，都是一次认真完成的交付。',
  },
  squirrel: {
    id: 'squirrel',
    callName: '松鼠',
    latin: 'Sciuridae',
    accent: '#A45F36',
    soft: '#F0DCCA',
    fieldNote: '把重要的东西藏好，下次一定找得到。',
  },
};

export function isSpeciesId(value: unknown): value is SpeciesId {
  return typeof value === 'string' && (SPECIES_ORDER as string[]).includes(value);
}
