import { useId } from "react";
import { SvgGradient } from "./DesignGradient";
import { ArrowRight, Plus, Download, Play, ChevronDown, Trash2, Command, ChevronRight, ChevronLeft, ArrowLeft, Check, X, Search, Menu, Settings, User, Users, Globe, Languages, Moon, Sun, Wifi, MapPin, Navigation, Accessibility, Bug, Flag, Mail, Pencil, Camera, Image, Bell, Heart, Star, House, ShoppingCart, CreditCard, Calendar, Clock, Lock, LogOut, Phone, Info, CircleHelp, ExternalLink, Upload, Filter, Ellipsis } from "lucide-react";
import type { CSSProperties } from "react";
import type { DesignNode } from "../../services/designs/model";
const icons = { "arrow-right": ArrowRight, plus: Plus, download: Download, play: Play, "chevron-down": ChevronDown, "trash-2": Trash2, command: Command, "chevron-right": ChevronRight, "chevron-left": ChevronLeft, "arrow-left": ArrowLeft, check: Check, x: X, search: Search, menu: Menu, settings: Settings, user: User, users: Users, globe: Globe, languages: Languages, moon: Moon, sun: Sun, wifi: Wifi, "map-pin": MapPin, navigation: Navigation, accessibility: Accessibility, bug: Bug, flag: Flag, mail: Mail, pencil: Pencil, camera: Camera, image: Image, bell: Bell, heart: Heart, star: Star, home: House, "shopping-cart": ShoppingCart, "credit-card": CreditCard, calendar: Calendar, clock: Clock, lock: Lock, "log-out": LogOut, phone: Phone, info: Info, "circle-help": CircleHelp, "external-link": ExternalLink, upload: Upload, filter: Filter, "more-horizontal": Ellipsis };
const style: CSSProperties = { display: "block", width: "100%", height: "100%", color: "inherit", pointerEvents: "none" };
export default function DesignIcon({ node }: { node: DesignNode }) {
  const id = `paint-${useId().replace(/:/g, '')}`;
  if (!node.icon) return null;
  const gradient = node.style.fillGradient, paint = gradient ? `url(#${id})` : 'currentColor';
  const width = node.icon.name === 'custom' ? node.icon.svg.viewBox[2] : 24, height = node.icon.name === 'custom' ? node.icon.svg.viewBox[3] : 24;
  const origin = node.icon.name === 'custom' ? { x: node.icon.svg.viewBox[0], y: node.icon.svg.viewBox[1] } : {};
  const inherited = gradient && <SvgGradient id={id} gradient={gradient} width={width} height={height} {...origin} />;
  if (node.icon.name === "custom") return <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox={node.icon.svg.viewBox.join(" ")} fill="none" stroke={paint} strokeWidth={node.icon.strokeWidth} strokeLinecap="round" strokeLinejoin="round" style={style}>
    <defs>{inherited}{node.icon.svg.paths.map((path, index) => <g key={index}>{path.fillGradient && <SvgGradient id={`${id}-fill-${index}`} gradient={path.fillGradient} width={width} height={height} {...origin} />}{path.strokeGradient && <SvgGradient id={`${id}-stroke-${index}`} gradient={path.strokeGradient} width={width} height={height} {...origin} />}</g>)}</defs>
    {node.icon.svg.paths.map((path, index) => <path key={index} d={path.d} fill={path.fillGradient ? `url(#${id}-fill-${index})` : path.fill === 'currentColor' ? paint : path.fill} stroke={path.strokeGradient ? `url(#${id}-stroke-${index})` : path.stroke === 'currentColor' ? paint : path.stroke} fillRule={path.fillRule} />)}
  </svg>;
  const Icon = icons[node.icon.name];
  return <Icon aria-hidden="true" stroke={paint} strokeWidth={node.icon.strokeWidth} style={style}><defs>{inherited}</defs></Icon>;
}
