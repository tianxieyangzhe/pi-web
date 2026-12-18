export type GenerationSkillView = {id:string;name:string;description:string;sha256:string};
export type GenerationSkill = GenerationSkillView & {content:string};
export interface GenerationSkills {
  list(): {defaultSkillId:null;skills:GenerationSkillView[]};
  read(id:string): GenerationSkill;
}
