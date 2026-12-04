export type MetalTriple = readonly [string, string, string];
export interface MetalPalette {
  rim: readonly [string, string, string, string];
  panel: MetalTriple;
  buttonRim: MetalTriple;
  button: MetalTriple;
  buttonInk: string;
  subtleRim: MetalTriple;
  subtleFace: MetalTriple;
  glow: string;
}
export interface Theme {
  appBackground: string; surface: string; surfaceVariant: string;
  brandPrimary: string; brandSecondary: string;
  textPrimary: string; textSecondary: string; textTertiary: string;
  divider: string; error: string; success: string; isDark: boolean; metal: MetalPalette;
}
function mix(color: string, target: string, amount: number): string {
  const rgb = (v: string) => /^#[0-9a-f]{6}$/i.test(v) ? [1,3,5].map(i => parseInt(v.slice(i,i+2),16)) : [32,40,50];
  const a=rgb(color), b=rgb(target);
  return "#"+a.map((c,i)=>Math.round(c+(b[i]-c)*amount).toString(16).padStart(2,"0")).join("");
}
function makeMetal(surface:string, variant:string, accent:string, dark:boolean):MetalPalette {
  return {
    rim:[mix(surface,"#EAF0F5",dark?.43:.78),mix(surface,"#AEBBC8",.22),mix(surface,"#080D13",dark?.62:.25),mix(surface,accent,.25)],
    panel:[mix(surface,"#E7EDF4",dark?.07:.40),surface,mix(surface,"#080D13",dark?.21:.06)],
    buttonRim:[mix(accent,"#FFFFFF",.80),mix(accent,"#A6B8C8",.50),mix(accent,"#142333",.58)],
    button:[mix(accent,"#FFFFFF",.85),mix(accent,"#E5ECF2",.68),mix(accent,"#BAC9D6",.68)],
    buttonInk:"#13212D",
    subtleRim:[mix(variant,"#D7E2ED",dark?.32:.68),mix(variant,"#9BAEBE",.16),mix(variant,"#0A1119",dark?.53:.24)],
    subtleFace:[mix(variant,"#C9D6E2",dark?.12:.50),variant,mix(variant,"#080E15",dark?.24:.09)],
    glow:accent,
  };
}
/** Older callers and isolated renderers still receive a complete metallic palette. */
export function getMetalPalette(theme:Theme):MetalPalette {
  const p=theme?.metal;
  const tuple=(v:unknown,n:number)=>Array.isArray(v)&&v.length===n&&v.every(c=>typeof c==="string");
  if(p&&tuple(p.rim,4)&&tuple(p.panel,3)&&tuple(p.buttonRim,3)&&tuple(p.button,3)&&tuple(p.subtleRim,3)&&tuple(p.subtleFace,3)&&typeof p.buttonInk==="string"&&typeof p.glow==="string") return p;
  return makeMetal(theme?.surface??"#1A2028",theme?.surfaceVariant??"#293440",theme?.brandPrimary??"#E6B467",typeof theme?.isDark==="boolean"?theme.isDark:true);
}
type Input={background:string;surface:string;variant:string;accent:string;secondary:string;dark?:boolean};
function createTheme({background,surface,variant,accent,secondary,dark=true}:Input):Theme {
  return {
    appBackground:background,surface,surfaceVariant:variant,brandPrimary:accent,brandSecondary:secondary,
    textPrimary:dark?"#EFF3F7":"#1D2B38",textSecondary:dark?"#B7C2CD":"#4C5D6D",textTertiary:dark?"#8F9EAD":"#657586",
    divider:mix(variant,dark?"#CFD9E2":"#27394B",dark?.11:.13),error:dark?"#F18C92":"#AD3544",success:dark?"#91C9AD":"#276B52",
    isDark:dark,metal:makeMetal(surface,variant,accent,dark),
  };
}
export const themes:Record<string,Theme>={
  default:createTheme({background:"#E9EDF1",surface:"#F5F7FA",variant:"#DCE3EA",accent:"#355D7C",secondary:"#477C81",dark:false}),
  dark:createTheme({background:"#101318",surface:"#1A2028",variant:"#29333E",accent:"#E6B467",secondary:"#F1D6A9"}),
  light:createTheme({background:"#EDF0F2",surface:"#FCFDFE",variant:"#E0E5EA",accent:"#645A92",secondary:"#3F7F82",dark:false}),
  midnight:createTheme({background:"#10151D",surface:"#192330",variant:"#27364A",accent:"#9BBEF0",secondary:"#C5D7F1"}),
  sunset:createTheme({background:"#19141F",surface:"#28212F",variant:"#3B2E43",accent:"#DAB0D9",secondary:"#E8B3A1"}),
  ocean:createTheme({background:"#101A23",surface:"#1C2A37",variant:"#293D50",accent:"#8DC2E6",secondary:"#8DCFD6"}),
  automotive:createTheme({background:"#0E141B",surface:"#1A242F",variant:"#293B4B",accent:"#8ED7E9",secondary:"#E3B577"}),
  burgundy:createTheme({background:"#191316",surface:"#291E24",variant:"#3D2C35",accent:"#DEA1B1",secondary:"#E6C4AF"}),
  forest:createTheme({background:"#111A16",surface:"#1D2A23",variant:"#2B3C32",accent:"#ACCBB0",secondary:"#D1C38C"}),
  amber:createTheme({background:"#171714",surface:"#25261F",variant:"#37382C",accent:"#E9C777",secondary:"#E9DBAC"}),
  copper:createTheme({background:"#1A1614",surface:"#2A2421",variant:"#3E322C",accent:"#E3AD86",secondary:"#F0CAB0"}),
  teal:createTheme({background:"#101B1C",surface:"#1B2C2E",variant:"#2A3F41",accent:"#8CCDC9",secondary:"#BBD9C7"}),
};
export const themeDetails:Record<string,{name:string;description:string}>={
  default:{name:"Default",description:"Cool silver · blue steel"},
  dark:{name:"Dark",description:"Graphite · warm amber"},
  light:{name:"Light",description:"Pearl silver · soft violet"},
  midnight:{name:"Midnight Blue",description:"Deep navy · polished blue"},
  sunset:{name:"Sunset Purple",description:"Smoked plum · rose silver"},
  ocean:{name:"Ocean Blue",description:"Marine steel · clear blue"},
  automotive:{name:"Automotive",description:"Carbon steel · ice blue"},
  burgundy:{name:"Burgundy",description:"Wine metal · rose chrome"},
  forest:{name:"Forest Green",description:"Deep green · satin sage"},
  amber:{name:"Amber",description:"Dark pewter · soft gold"},
  copper:{name:"Copper Orange",description:"Smoked metal · warm copper"},
  teal:{name:"Teal",description:"Petrol steel · brushed aqua"},
};
