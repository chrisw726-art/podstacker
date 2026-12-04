import React from "react";
import {Pressable,StyleSheet,Text,View,type PressableProps,type StyleProp,type ViewStyle} from "react-native";
import {Ionicons} from "@expo/vector-icons";
import {LinearGradient} from "expo-linear-gradient";
import {useTheme} from "../theme/ThemeProvider";
import {getMetalPalette} from "../theme/themes";
type Icon=React.ComponentProps<typeof Ionicons>["name"]|React.ReactElement;
type Action=PressableProps["onPress"];
function Brush({light=false}:{light?:boolean}) {
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>{[12,26,40,54,68,82].map(top=><View key={top} style={{position:"absolute",left:0,right:0,top:`${top}%`,height:StyleSheet.hairlineWidth,backgroundColor:light?"#FFFFFF24":"#FFFFFF09"}}/>)}</View>;
}
export function MetalSurface({children,style,contentStyle,testID}:{children:React.ReactNode;style?:StyleProp<ViewStyle>;contentStyle?:StyleProp<ViewStyle>;testID?:string}) {
  const theme=useTheme(),p=getMetalPalette(theme);
  const given=StyleSheet.flatten(style)?.borderRadius,radius=typeof given==="number"?given:16;
  return <LinearGradient colors={p.rim} locations={[0,.28,.74,1]} start={{x:0,y:0}} end={{x:1,y:1}} testID={testID} style={[styles.surfaceRim,{borderRadius:radius},style]}>
    <LinearGradient colors={p.panel} locations={[0,.45,1]} style={[styles.surfaceFace,{borderRadius:Math.max(0,radius-1)},contentStyle]}><Brush light={theme?.isDark===false}/>{children}</LinearGradient>
  </LinearGradient>;
}
export function MetalPlayButton({playing,onPress,size=48,disabled=false,testID,accessibilityLabel}:{playing:boolean;onPress:Action;size?:number;disabled?:boolean;testID?:string;accessibilityLabel?:string}) {
  const p=getMetalPalette(useTheme());
  return <Pressable onPress={onPress} disabled={disabled} testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel??(playing?"Pause":"Play")} accessibilityState={{disabled}} hitSlop={Math.max(0,(44-size)/2)} style={({pressed})=>({width:size,height:size,borderRadius:size/2,opacity:disabled?.42:pressed?.78:1,transform:[{scale:pressed?.96:1}]})}>
    <LinearGradient colors={p.buttonRim} start={{x:0,y:0}} end={{x:1,y:1}} style={{flex:1,borderRadius:size/2,padding:1.5}}><LinearGradient colors={p.button} locations={[0,.46,1]} style={[styles.playFace,{borderRadius:size/2}]}><Ionicons name={playing?"pause":"play"} size={Math.round(size*.43)} color={p.buttonInk} style={{marginLeft:playing?0:2}}/></LinearGradient></LinearGradient>
  </Pressable>;
}
export function MetalButton({label,icon,onPress,disabled=false,testID,tone="default",accessibilityLabel,accessibilityHint}:{label:string;icon?:Icon;onPress:Action;disabled?:boolean;testID?:string;tone?:"default"|"subtle"|"accent"|"danger";accessibilityLabel?:string;accessibilityHint?:string}) {
  const theme=useTheme(),p=getMetalPalette(theme),accent=tone==="accent";
  const ink=tone==="danger"?theme.error:accent?p.buttonInk:theme.textPrimary;
  return <Pressable onPress={onPress} disabled={disabled} testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel??label} accessibilityHint={accessibilityHint} accessibilityState={{disabled}} style={({pressed})=>({opacity:disabled?.42:pressed?.76:1,minHeight:44,borderRadius:12})}><LinearGradient colors={accent?p.buttonRim:p.subtleRim} start={{x:0,y:0}} end={{x:1,y:1}} style={styles.buttonRim}><LinearGradient colors={accent?p.button:p.subtleFace} locations={[0,.48,1]} style={styles.buttonFace}>{typeof icon==="string"?<Ionicons name={icon} size={17} color={ink}/>:icon}<Text numberOfLines={1} style={{color:ink,fontWeight:"700",fontSize:12}}>{label}</Text></LinearGradient></LinearGradient></Pressable>;
}
const styles=StyleSheet.create({
  surfaceRim:{padding:1,shadowColor:"#000000",shadowOpacity:.15,shadowRadius:8,shadowOffset:{width:0,height:3},elevation:2},
  surfaceFace:{overflow:"hidden"},
  playFace:{flex:1,alignItems:"center",justifyContent:"center",borderWidth:StyleSheet.hairlineWidth,borderColor:"#FFFFFF75"},
  buttonRim:{flex:1,borderRadius:12,padding:1},
  buttonFace:{flex:1,minHeight:42,borderRadius:11,paddingHorizontal:13,paddingVertical:10,flexDirection:"row",alignItems:"center",justifyContent:"center",gap:7,overflow:"hidden"},
});
