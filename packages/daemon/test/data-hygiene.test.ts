// spec/core/worktree.md, "Story: Enforce disk budgets, test-gated auto-merge to develop, and zero-data-loss worktree pruning"; spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Session, Worktree } from "@vibemux/core";
import { afterEach, describe, expect, test } from "vitest";
import {
  DaemonStore,
  openVibemuxDaemon,
  type VibemuxDaemon,
  detectProjectDefaultBranch,
  startDaemonServer,
  type BootstrapEnableResponse,
  type BootstrapRedeemPendingResponse,
  type ControlPlaneSnapshot,
  type EnrollmentApproveResponse,
  type EnrollmentClaimResponse,
  type PairingCreateResult,
  type ProjectRecord,
  type RunningDaemonServer,
  type SessionRecord,
} from "../src/index.vibe";
import { fetchHttp, initGitRepo, runGitCommand, waitForCondition } from "./helpers.ts";

const tempDirs: string[] = [];
const runningServers: RunningDaemonServer[] = [];
const runningDaemons: VibemuxDaemon[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initGitRepoOnBranch(repoDir: string, branch: string): void {
  mkdirSync(repoDir, { recursive: true });
  expect(runGitCommand(repoDir, ["init", "-b", branch]).status).toBe(0);
  expect(runGitCommand(repoDir, ["config", "user.name", "Vibemux Test"]).status).toBe(0);
  expect(runGitCommand(repoDir, ["config", "user.email", "test@vibemux.local"]).status).toBe(0);
  writeFileSync(join(repoDir, "README.md"), "# test\n", "utf8");
  expect(runGitCommand(repoDir, ["add", "README.md"]).status).toBe(0);
  expect(runGitCommand(repoDir, ["commit", "-m", "initial commit"]).status).toBe(0);
}

function createFakeSshScript(dir: string): string {
  const scriptPath = join(dir, "fake-ssh.sh");
  writeFileSync(scriptPath, '#!/bin/sh\necho "FAKE_SSH:$*"\n', { mode: 0o700 });
  chmodSync(scriptPath, 0o700);
  return scriptPath;
}

async function mintScopedGrant(
  baseUrl: string,
  adminToken: string,
  scopes: readonly string[],
  label: string,
): Promise<{ readonly grantId: string; readonly deviceToken: string }> {
  const deviceId = `dev-${randomBytes(4).toString("hex")}`;
  const devicePublicKey = `MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE${deviceId.replace(/[^a-z0-9]/gi, "")}11223344`;
  const enabled = await fetchHttp(`${baseUrl}/api/pair/bootstrap/enable`, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
    body: { rotate: true },
  });
  expect(enabled.status).toBe(200);
  const bootstrapSecret = (enabled.json as BootstrapEnableResponse).bootstrapRecord.bootstrapSecret;

  const pending = await fetchHttp(`${baseUrl}/api/pair/bootstrap/redeem`, {
    method: "POST",
    body: {
      bootstrapSecret,
      deviceId,
      deviceLabel: label,
      devicePublicKey,
      requestedScopes: scopes,
    },
  });
  expect(pending.status).toBe(202);
  const pendingData = pending.json as BootstrapRedeemPendingResponse;

  const approved = await fetchHttp(`${baseUrl}/api/pair/enrollments/${pendingData.enrollmentId}/approve`, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
    body: { scopes },
  });
  expect(approved.status).toBe(200);
  const approveData = approved.json as EnrollmentApproveResponse;

  const claimed = await fetchHttp(`${baseUrl}/api/pair/enrollments/${pendingData.enrollmentId}/claim`, {
    method: "POST",
    body: {
      claimSecret: pendingData.claimSecret,
      deviceId,
      devicePublicKey,
    },
  });
  expect(claimed.status).toBe(201);
  const claimData = claimed.json as EnrollmentClaimResponse;
  if (claimData.status !== "approved") {
    throw new Error("Expected approved claim response");
  }
  return { grantId: approveData.grant.grantId, deviceToken: claimData.deviceToken };
}

afterEach(async () => {
  while (runningServers.length > 0) {
    const srv = runningServers.pop();
    if (srv) {
      await srv.close();
    }
  }
  while (runningDaemons.length > 0) {
    const daemon = runningDaemons.pop();
    if (daemon) {
      await daemon.shutdown();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Worktree reconciliation and WtPruned hygiene (spec/core/worktree.md, "Story: Enforce disk budgets, test-gated auto-merge to develop, and zero-data-loss worktree pruning")', () => {
  test("reconciles externally deleted dirty worktrees to WtPruned with dirty=false across snapshot, scan, and restart", async () => {
    const root = makeTempDir("vibemux-hygiene-wt-");
    const dataDir = join(root, "data");
    const repoDir = join(root, "repo");
    initGitRepo(repoDir);

    const daemon = await openVibemuxDaemon({ dataDir, minFreeDiskMb: 128, harnessesOverride: [], coordinatorUsePty: false });
    runningDaemons.push(daemon);

    await daemon.registerProject({ id: "repo", name: "Repo", rootPath: repoDir, autoMerge: false });

    const backedUpWt = await daemon.createManagedWorktree({ projectId: "repo", branch: "feat/backed-up" });
    writeFileSync(join(backedUpWt.path, "wip.txt"), "unsaved change\n", "utf8");
    const vanishedWt = await daemon.createManagedWorktree({ projectId: "repo", branch: "feat/vanished" });
    writeFileSync(join(vanishedWt.path, "committed.txt"), "commit 1\n", "utf8");
    expect(runGitCommand(vanishedWt.path, ["add", "committed.txt"]).status).toBe(0);
    expect(runGitCommand(vanishedWt.path, ["commit", "-m", "unpushed work"]).status).toBe(0);
    writeFileSync(join(vanishedWt.path, "dirty.txt"), "uncommitted\n", "utf8");

    const beforeDelete = await daemon.scanWorktrees();
    expect(beforeDelete.find((w) => w.id === backedUpWt.id)?.status).toBe("WtDirty");
    expect(beforeDelete.find((w) => w.id === vanishedWt.id)?.status).toBe("WtDirty");

    await daemon.backupWorktree(backedUpWt.id);
    const prunedBacked = await daemon.pruneWorktree(backedUpWt.id);
    expect(prunedBacked.worktree.pruned).toBe(true);
    expect(prunedBacked.worktree.status).toBe("WtPruned");
    expect(prunedBacked.worktree.dirty).toBe(false);
    expect(prunedBacked.worktree.unpushedCommits).toBe(0);

    rmSync(vanishedWt.path, { recursive: true, force: true });
    expect(existsSync(vanishedWt.path)).toBe(false);

    const snap = await daemon.getSnapshot();
    const reconciled = snap.worktrees.find((w) => w.id === vanishedWt.id);
    expect(reconciled?.status).toBe("WtPruned");
    expect(reconciled?.pruned).toBe(true);
    expect(reconciled?.dirty).toBe(false);
    expect(reconciled?.unpushedCommits).toBe(0);

    const activeDirty = snap.worktrees.filter((w) => !w.pruned && (w.dirty || w.status === "WtDirty"));
    expect(activeDirty).toHaveLength(0);
    expect(snap.worktrees.every((w) => !w.pruned || (!w.dirty && w.unpushedCommits === 0))).toBe(true);

    const porcelainAfter = runGitCommand(repoDir, ["worktree", "list", "--porcelain"]);
    expect(porcelainAfter.status).toBe(0);
    expect(porcelainAfter.stdout).not.toContain(vanishedWt.path);

    const scannedAgain = await daemon.scanWorktrees();
    expect(scannedAgain.every((w) => w.pruned && !w.dirty && w.unpushedCommits === 0)).toBe(true);

    await daemon.shutdown();
    runningDaemons.pop();

    const daemonRestarted = await openVibemuxDaemon({ dataDir, minFreeDiskMb: 128, harnessesOverride: [], coordinatorUsePty: false });
    runningDaemons.push(daemonRestarted);
    const snapAfterRestart = await daemonRestarted.getSnapshot();
    expect(snapAfterRestart.worktrees.every((w) => w.status === "WtPruned" && w.pruned && !w.dirty && w.unpushedCommits === 0)).toBe(true);
  });

  test("heals legacy dirty WtPruned rows on startup and allows direct prune of a missing dirty worktree", async () => {
    const root = makeTempDir("vibemux-hygiene-legacy-wt-");
    const dataDir = join(root, "data");
    const repoDir = join(root, "repo");
    initGitRepo(repoDir);

    const daemon1 = await openVibemuxDaemon({ dataDir, minFreeDiskMb: 128, harnessesOverride: [], coordinatorUsePty: false });
    runningDaemons.push(daemon1);
    await daemon1.registerProject({ id: "repo", name: "Repo", rootPath: repoDir });
    const wt = await daemon1.createManagedWorktree({ projectId: "repo", branch: "feat/direct-prune" });
    writeFileSync(join(wt.path, "dirty.txt"), "wip\n", "utf8");
    await daemon1.scanWorktrees();

    rmSync(wt.path, { recursive: true, force: true });
    const prunedDirect = await daemon1.pruneWorktree(wt.id);
    expect(prunedDirect.worktree.pruned).toBe(true);
    expect(prunedDirect.worktree.status).toBe("WtPruned");
    expect(prunedDirect.worktree.dirty).toBe(false);
    expect(prunedDirect.worktree.unpushedCommits).toBe(0);

    await daemon1.shutdown();
    runningDaemons.pop();

    const rawDb = new DatabaseSync(join(dataDir, "vibemux.db"));
    rawDb
      .prepare("UPDATE worktrees SET dirty = 1, unpushed_commits = 3, pruned = 1, status = 'WtPruned' WHERE id = ?")
      .run(wt.id);
    rawDb.close();

    const storeCheck = new DaemonStore(dataDir);
    const mapped = storeCheck.getWorktree(wt.id);
    expect(mapped?.pruned).toBe(true);
    expect(mapped?.status).toBe("WtPruned");
    expect(mapped?.dirty).toBe(false);
    expect(mapped?.unpushedCommits).toBe(0);
    storeCheck.close();

    const daemon2 = await openVibemuxDaemon({ dataDir, minFreeDiskMb: 128, harnessesOverride: [], coordinatorUsePty: false });
    runningDaemons.push(daemon2);
    const snap2 = await daemon2.getSnapshot();
    const healed = snap2.worktrees.find((w) => w.id === wt.id);
    expect(healed?.dirty).toBe(false);
    expect(healed?.unpushedCommits).toBe(0);
    await daemon2.shutdown();
    runningDaemons.pop();

    const verifyDb = new DatabaseSync(join(dataDir, "vibemux.db"), { readOnly: true });
    const rawRow = verifyDb.prepare("SELECT dirty, unpushed_commits, pruned, status FROM worktrees WHERE id = ?").get(wt.id) as {
      readonly dirty: number;
      readonly unpushed_commits: number;
      readonly pruned: number;
      readonly status: string;
    };
    verifyDb.close();
    expect(rawRow).toEqual({ dirty: 0, unpushed_commits: 0, pruned: 1, status: "WtPruned" });
  });
});

describe('Non-bogus default branch detection, SSH sessions, and admin-gated DELETE /api/projects/:id (spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival")', () => {
  test("detects real git HEAD branch, defaults non-git directories to main, and assigns ssh branch to SSH projects and sessions", async () => {
    const root = makeTempDir("vibemux-hygiene-branches-");
    const dataDir = join(root, "data");
    const homeDir = join(root, "home");
    const plainDir = join(root, "plain-folder");
    const mainRepo = join(root, "main-repo");
    const customRepo = join(root, "custom-repo");
    const developRepo = join(root, "develop-repo");
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(plainDir, { recursive: true });
    initGitRepoOnBranch(mainRepo, "main");
    initGitRepoOnBranch(customRepo, "release/v2");
    initGitRepoOnBranch(developRepo, "develop");
    const fakeSsh = createFakeSshScript(root);

    expect(detectProjectDefaultBranch(plainDir)).toBe("main");
    expect(detectProjectDefaultBranch(mainRepo)).toBe("main");
    expect(detectProjectDefaultBranch(customRepo)).toBe("release/v2");
    expect(detectProjectDefaultBranch(developRepo)).toBe("develop");

    const srv = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      homeDir,
      sshBinary: fakeSsh,
      harnessesOverride: [],
      coordinatorUsePty: false,
    });
    runningServers.push(srv);

    const plainRes = await fetchHttp(`${srv.url}/api/projects`, {
      method: "POST",
      body: { id: "plain", name: "Plain Folder", rootPath: plainDir, harness: "shell" },
    });
    expect(plainRes.status).toBe(201);
    const plainBody = plainRes.json as { readonly project: ProjectRecord; readonly rootSession: SessionRecord };
    expect(plainBody.project.defaultBranch).toBe("main");
    expect(plainBody.rootSession.branch).toBe("main");

    const mainRes = await fetchHttp(`${srv.url}/api/projects`, {
      method: "POST",
      body: { id: "main-proj", name: "Main Repo", rootPath: mainRepo, harness: "shell" },
    });
    expect(mainRes.status).toBe(201);
    expect((mainRes.json as { readonly project: ProjectRecord }).project.defaultBranch).toBe("main");

    const customRes = await fetchHttp(`${srv.url}/api/projects`, {
      method: "POST",
      body: { id: "custom-proj", name: "Custom Repo", rootPath: customRepo, harness: "shell" },
    });
    expect(customRes.status).toBe(201);
    expect((customRes.json as { readonly project: ProjectRecord }).project.defaultBranch).toBe("release/v2");

    const devRes = await fetchHttp(`${srv.url}/api/projects`, {
      method: "POST",
      body: { id: "dev-proj", name: "Develop Repo", rootPath: developRepo, harness: "shell" },
    });
    expect(devRes.status).toBe(201);
    expect((devRes.json as { readonly project: ProjectRecord }).project.defaultBranch).toBe("develop");

    const sshDefaultRes = await fetchHttp(`${srv.url}/api/devices/ssh-session`, {
      method: "POST",
      body: { host: "lab-host" },
    });
    expect(sshDefaultRes.status).toBe(201);
    const sshDefaultBody = sshDefaultRes.json as { readonly project: ProjectRecord; readonly session: SessionRecord };
    expect(sshDefaultBody.project.id).toBe("ssh-devices");
    expect(sshDefaultBody.project.defaultBranch).toBe("ssh");
    expect(sshDefaultBody.session.branch).toBe("ssh");

    const sshExplicitRes = await fetchHttp(`${srv.url}/api/devices/ssh-session`, {
      method: "POST",
      body: { host: "lab-host", projectId: "main-proj" },
    });
    expect(sshExplicitRes.status).toBe(201);
    const sshExplicitBody = sshExplicitRes.json as { readonly project: ProjectRecord; readonly session: SessionRecord };
    expect(sshExplicitBody.project.id).toBe("main-proj");
    expect(sshExplicitBody.session.branch).toBe("ssh");
  });

  test("enforces admin auth on DELETE /api/projects/:id, blocks vibe-coordinator, cascades cleanup, preserves machine invariants, and allows re-registration", async () => {
    const root = makeTempDir("vibemux-hygiene-delete-");
    const dataDir = join(root, "data");
    const homeDir = join(root, "home");
    const repoDir = join(root, "repo");
    mkdirSync(homeDir, { recursive: true });
    initGitRepoOnBranch(repoDir, "main");
    const fakeSsh = createFakeSshScript(root);
    const adminToken = `adm_${randomBytes(16).toString("hex")}`;

    const srv1 = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      token: adminToken,
      homeDir,
      sshBinary: fakeSsh,
      harnessesOverride: [],
      coordinatorUsePty: false,
    });
    runningServers.push(srv1);

    const created = await fetchHttp(`${srv1.url}/api/projects`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}` },
      body: { id: "qa-proj", name: "QA Workspace", rootPath: repoDir, harness: "shell" },
    });
    expect(created.status).toBe(201);

    const spawned = await fetchHttp(`${srv1.url}/api/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        id: "qa-child",
        projectId: "qa-proj",
        harness: "shell",
        command: "/bin/sh",
        args: ["-c", "echo QA_OUTPUT; sleep 30"],
        usePty: false,
      },
    });
    expect(spawned.status).toBe(201);
    await waitForCondition(async () => (await srv1.daemon.captureSession("qa-child")).text.includes("QA_OUTPUT"));

    const queued = await fetchHttp(`${srv1.url}/api/sessions/qa-child/send`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}` },
      body: { text: "queued follow-up", mode: "queue" },
    });
    expect(queued.status).toBe(200);

    const wt = await srv1.daemon.createManagedWorktree({ projectId: "qa-proj", branch: "feat/qa-wt" });
    expect(existsSync(wt.path)).toBe(true);

    const sshOpen = await fetchHttp(`${srv1.url}/api/devices/ssh-session`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}` },
      body: { host: "box1" },
    });
    expect(sshOpen.status).toBe(201);

    const scopedGrant = await mintScopedGrant(srv1.url, adminToken, ["read", "chat", "glass:control"], "remote-client");
    const pairCreate = await fetchHttp(`${srv1.url}/api/pair/create`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}` },
      body: { baseUrl: srv1.url },
    });
    expect(pairCreate.status).toBe(201);
    const pairRedeem = await fetchHttp(`${srv1.url}/api/pair/redeem`, {
      method: "POST",
      body: { code: (pairCreate.json as PairingCreateResult).code, label: "legacy-client" },
    });
    expect(pairRedeem.status).toBe(200);
    const legacyToken = (pairRedeem.json as { readonly token: string }).token;

    const scopedDenied = await fetchHttp(`${srv1.url}/api/projects/qa-proj`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${scopedGrant.deviceToken}` },
    });
    expect(scopedDenied.status).toBe(403);
    expect((scopedDenied.json as { readonly code?: string }).code).toBe("ADMIN_REQUIRED");

    const legacyDenied = await fetchHttp(`${srv1.url}/api/projects/qa-proj`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${legacyToken}` },
    });
    expect(legacyDenied.status).toBe(403);
    expect((legacyDenied.json as { readonly code?: string }).code).toBe("ADMIN_REQUIRED");

    const coordDenied = await fetchHttp(`${srv1.url}/api/projects/vibe-coordinator`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(coordDenied.status).toBe(409);
    expect((coordDenied.json as { readonly code?: string }).code).toBe("RESERVED_PROJECT_ID");

    const missingRes = await fetchHttp(`${srv1.url}/api/projects/does-not-exist`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(missingRes.status).toBe(404);
    expect((missingRes.json as { readonly code?: string }).code).toBe("PROJECT_NOT_FOUND");

    const deletedQa = await fetchHttp(`${srv1.url}/api/projects/qa-proj`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(deletedQa.status).toBe(200);
    expect(deletedQa.json).toEqual({
      ok: true,
      projectId: "qa-proj",
      removedSessions: 2,
      removedWorktrees: 1,
    });

    const deletedSsh = await fetchHttp(`${srv1.url}/api/projects/ssh-devices`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(deletedSsh.status).toBe(200);
    expect((deletedSsh.json as { readonly ok: boolean; readonly projectId: string }).projectId).toBe("ssh-devices");

    expect(existsSync(repoDir)).toBe(true);
    expect(existsSync(wt.path)).toBe(true);

    const snapRes = await fetchHttp(`${srv1.url}/api/snapshot`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(snapRes.status).toBe(200);
    const snap = snapRes.json as ControlPlaneSnapshot;
    expect(snap.projects.some((p) => p.id === "qa-proj" || p.id === "ssh-devices")).toBe(false);
    expect(snap.sessions.some((s) => s.projectId === "qa-proj" || s.projectId === "ssh-devices")).toBe(false);
    expect(snap.worktrees.some((w) => w.projectId === "qa-proj")).toBe(false);

    const sessionMachineRaw = srv1.daemon.store.loadMachineState("session");
    const worktreeMachineRaw = srv1.daemon.store.loadMachineState("worktree");
    expect(Session.parseState(sessionMachineRaw)).toBeDefined();
    expect(Worktree.parseState(worktreeMachineRaw)).toBeDefined();

    await srv1.close();
    runningServers.pop();

    const srv2 = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      token: adminToken,
      homeDir,
      sshBinary: fakeSsh,
      harnessesOverride: [],
      coordinatorUsePty: false,
    });
    runningServers.push(srv2);

    const snap2Res = await fetchHttp(`${srv2.url}/api/snapshot`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(snap2Res.status).toBe(200);
    const snap2 = snap2Res.json as ControlPlaneSnapshot;
    expect(snap2.projects.some((p) => p.id === "qa-proj" || p.id === "ssh-devices")).toBe(false);

    const reRegistered = await fetchHttp(`${srv2.url}/api/projects`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}` },
      body: { id: "qa-proj", name: "QA Workspace Restored", rootPath: repoDir, harness: "shell" },
    });
    expect(reRegistered.status).toBe(201);

    const reSsh = await fetchHttp(`${srv2.url}/api/devices/ssh-session`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}` },
      body: { host: "box2" },
    });
    expect(reSsh.status).toBe(201);
    const reSshBody = reSsh.json as { readonly project: ProjectRecord; readonly session: SessionRecord };
    expect(reSshBody.project.id).toBe("ssh-devices");
    expect(reSshBody.project.defaultBranch).toBe("ssh");
    expect(reSshBody.session.branch).toBe("ssh");
  });
});
