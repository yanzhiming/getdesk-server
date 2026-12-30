/**
 * Unified adapter registry for all GetDesk distributions.
 */
import { readFileSync } from 'node:fs';
import { desktopAdapter, desktopSources } from './desktop.js';
import ubuntu from './ubuntu.js';
import fedora from './fedora.js';
import linuxMint from './linux-mint.js';
import nixos from './nixos.js';
import bazzite from './bazzite.js';
import popOs from './pop-os.js';
import debian from './debian.js';
import opensuse from './opensuse.js';
import haiku from './haiku.js';
import ghostbsd from './ghostbsd.js';
import tuxedoOs from './tuxedo-os.js';
import nomadbsd from './nomadbsd.js';
import vanillaOs from './vanilla-os.js';
import reactos from './reactos.js';
import kaihongos from './kaihongos.js';
import deepin from './deepin.js';
import openkylin from './openkylin.js';
import cachyos from './cachyos.js';
import mxLinux from './mx-linux.js';
import zorinOs from './zorin-os.js';
import endeavouros from './endeavouros.js';
import manjaro from './manjaro.js';
import omarchy from './omarchy.js';
import voidLinux from './void-linux.js';
import elementaryOs from './elementary-os.js';
import garuda from './garuda.js';
import kdeNeon from './kde-neon.js';
import kaliLinux from './kali-linux.js';
import solus from './solus.js';
import linuxfx from './linuxfx.js';
import gxdeOs from './gxde-os.js';
import salix from './salix.js';

export const ADAPTER_LIST = [
  cachyos,
  linuxMint,
  mxLinux,
  popOs,
  debian,
  zorinOs,
  fedora,
  endeavouros,
  ubuntu,
  manjaro,
  bazzite,
  omarchy,
  opensuse,
  nixos,
  tuxedoOs,
  voidLinux,
  elementaryOs,
  garuda,
  kdeNeon,
  kaliLinux,
  openkylin,
  vanillaOs,
  solus,
  linuxfx,
  deepin,
  gxdeOs,
  salix,
  reactos,
  haiku,
  ghostbsd,
  kaihongos,
  nomadbsd,
  ...JSON.parse(readFileSync(new URL('../registry/distros.json',import.meta.url),'utf8'))
    .filter(d => Object.hasOwn(desktopSources,d.slug)).map(desktopAdapter),
];

export const ADAPTERS = Object.fromEntries(ADAPTER_LIST.map((a) => [a.slug, a]));

export default ADAPTERS;
