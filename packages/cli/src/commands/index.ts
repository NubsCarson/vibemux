import type { RegisteredCommand } from "../runner.ts";
import { antigravitySidecarCommand } from "./antigravity-sidecar.ts";
import { attachPtyCommand } from "./attach-pty.ts";
import { attachCommand } from "./attach.ts";
import { chatsCommand } from "./chats.ts";
import { configCommand } from "./config.ts";
import { coordinatorCommand } from "./coordinator.ts";
import { daemonCommand } from "./daemon.ts";
import { deployCommand } from "./deploy.ts";
import { deviceCommand } from "./device.ts";
import { doctorCommand } from "./doctor.ts";
import { herdrCommand } from "./herdr.ts";
import { askCommand, mcpCommand, nodeCommand, pairCommand, skillCommand } from "./mesh.ts";
import { postureCommand } from "./posture.ts";
import { accountCommand, quotaCommand } from "./quota.ts";
import { remoteCommand } from "./remote.ts";
import { resumeCommand } from "./resume.ts";
import { rexCommand } from "./rex.ts";
import { serviceCommand } from "./service.ts";
import {
  captureCommand,
  checkpointsCommand,
  closeCommand,
  diffCommand,
  lsCommand,
  projectCommand,
  putCommand,
  rollbackCommand,
  runCommand,
  searchCommand,
  sendCommand,
  sendKeyCommand,
  spawnCommand,
  undoCloseCommand,
  waitCommand,
} from "./sessions.ts";
import { statusCommand } from "./status.ts";
import { vaultCommand } from "./vault.ts";
import { voiceCommand } from "./voice.ts";
import { worktreeCommand } from "./worktree.ts";

export const commands: readonly RegisteredCommand[] = [
  statusCommand,
  deployCommand,
  deviceCommand,
  daemonCommand,
  serviceCommand,
  coordinatorCommand,
  projectCommand,
  chatsCommand,
  lsCommand,
  spawnCommand,
  runCommand,
  sendCommand,
  sendKeyCommand,
  captureCommand,
  checkpointsCommand,
  diffCommand,
  rollbackCommand,
  waitCommand,
  putCommand,
  askCommand,
  searchCommand,
  accountCommand,
  quotaCommand,
  worktreeCommand,
  nodeCommand,
  pairCommand,
  remoteCommand,
  postureCommand,
  configCommand,
  attachCommand,
  attachPtyCommand,
  antigravitySidecarCommand,
  mcpCommand,
  skillCommand,
  doctorCommand,
  vaultCommand,
  voiceCommand,
  rexCommand,
  herdrCommand,
  resumeCommand,
  closeCommand,
  undoCloseCommand,
];
