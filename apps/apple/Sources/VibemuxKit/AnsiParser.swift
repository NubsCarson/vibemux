import Foundation
import SwiftUI

// MARK: - Terminal Color Palette

public struct AnsiTerminalPalette: Sendable {
    public let defaultForeground: Color
    public let standard: [Color] // 8 normal colors (30..37)
    public let bright: [Color]   // 8 bright colors (90..97)

    public init(defaultForeground: Color, standard: [Color], bright: [Color]) {
        self.defaultForeground = defaultForeground
        self.standard = standard
        self.bright = bright
    }

    /// Calm obsidian dark terminal palette inspired by Conductor & Rex.
    public static let dark = AnsiTerminalPalette(
        defaultForeground: Color(red: 0.87, green: 0.89, blue: 0.93),
        standard: [
            Color(red: 0.25, green: 0.28, blue: 0.34), // 0 black
            Color(red: 0.94, green: 0.44, blue: 0.46), // 1 red
            Color(red: 0.45, green: 0.84, blue: 0.62), // 2 green
            Color(red: 0.95, green: 0.77, blue: 0.42), // 3 yellow
            Color(red: 0.47, green: 0.69, blue: 0.98), // 4 blue
            Color(red: 0.78, green: 0.58, blue: 0.96), // 5 magenta
            Color(red: 0.42, green: 0.84, blue: 0.88), // 6 cyan
            Color(red: 0.84, green: 0.86, blue: 0.90), // 7 white
        ],
        bright: [
            Color(red: 0.46, green: 0.50, blue: 0.58), // 8 bright black (gray)
            Color(red: 0.99, green: 0.57, blue: 0.58), // 9 bright red
            Color(red: 0.58, green: 0.92, blue: 0.72), // 10 bright green
            Color(red: 0.98, green: 0.85, blue: 0.55), // 11 bright yellow
            Color(red: 0.60, green: 0.79, blue: 1.00), // 12 bright blue
            Color(red: 0.86, green: 0.70, blue: 0.99), // 13 bright magenta
            Color(red: 0.56, green: 0.92, blue: 0.95), // 14 bright cyan
            Color(red: 0.96, green: 0.97, blue: 0.99), // 15 bright white
        ]
    )

    /// Crisp studio light terminal palette with strong readability.
    public static let light = AnsiTerminalPalette(
        defaultForeground: Color(red: 0.13, green: 0.15, blue: 0.19),
        standard: [
            Color(red: 0.15, green: 0.17, blue: 0.21), // 0 black
            Color(red: 0.78, green: 0.17, blue: 0.21), // 1 red
            Color(red: 0.11, green: 0.52, blue: 0.29), // 2 green
            Color(red: 0.65, green: 0.44, blue: 0.04), // 3 yellow
            Color(red: 0.14, green: 0.39, blue: 0.82), // 4 blue
            Color(red: 0.53, green: 0.22, blue: 0.75), // 5 magenta
            Color(red: 0.06, green: 0.48, blue: 0.56), // 6 cyan
            Color(red: 0.43, green: 0.47, blue: 0.53), // 7 white
        ],
        bright: [
            Color(red: 0.42, green: 0.45, blue: 0.51), // 8 bright black
            Color(red: 0.86, green: 0.24, blue: 0.27), // 9 bright red
            Color(red: 0.14, green: 0.62, blue: 0.35), // 10 bright green
            Color(red: 0.74, green: 0.51, blue: 0.06), // 11 bright yellow
            Color(red: 0.20, green: 0.47, blue: 0.90), // 12 bright blue
            Color(red: 0.62, green: 0.29, blue: 0.84), // 13 bright magenta
            Color(red: 0.09, green: 0.56, blue: 0.65), // 14 bright cyan
            Color(red: 0.22, green: 0.25, blue: 0.30), // 15 bright white
        ]
    )

    public static func palette(for colorScheme: ColorScheme) -> AnsiTerminalPalette {
        colorScheme == .dark ? .dark : .light
    }

    func color256(_ code: Int) -> Color {
        if code < 8 {
            return standard[max(0, code)]
        }
        if code < 16 {
            return bright[code - 8]
        }
        if code < 232 {
            let idx = code - 16
            let r = idx / 36
            let g = (idx % 36) / 6
            let b = idx % 6
            let levels: [Double] = [0.0, 95.0 / 255.0, 135.0 / 255.0, 175.0 / 255.0, 215.0 / 255.0, 1.0]
            return Color(red: levels[r], green: levels[g], blue: levels[b])
        }
        let gray = Double(8 + (code - 232) * 10) / 255.0
        return Color(red: gray, green: gray, blue: gray)
    }
}

// MARK: - Parsed Terminal Line & OSC 7501 Extraction

public struct ParsedOsc7501Signal: Sendable, Equatable {
    public let state: Osc7501State
    public let message: String?

    public init(state: Osc7501State, message: String? = nil) {
        self.state = state
        self.message = message
    }
}

public struct AnsiTerminalLine: Identifiable, Sendable, Equatable {
    public let id: Int
    public let lineNumber: Int
    public let plainText: String
    public let attributed: AttributedString

    public init(id: Int, lineNumber: Int, plainText: String, attributed: AttributedString) {
        self.id = id
        self.lineNumber = lineNumber
        self.plainText = plainText
        self.attributed = attributed
    }
}

public struct AnsiCleanBlock: Identifiable, Sendable, Equatable {
    public enum Kind: Sendable, Equatable {
        case command
        case statusSuccess
        case statusWarning
        case statusError
        case output
    }

    public let id: Int
    public let kind: Kind
    public let startLine: Int
    public let lines: [AnsiTerminalLine]

    public init(id: Int, kind: Kind, startLine: Int, lines: [AnsiTerminalLine]) {
        self.id = id
        self.kind = kind
        self.startLine = startLine
        self.lines = lines
    }
}

public struct AnsiCleanCard: Identifiable, Sendable, Equatable {
    public enum Kind: String, Sendable, Equatable {
        case toolCall
        case fileEdit
        case testSummary
        case commandOutput

        public var sfSymbol: String {
            switch self {
            case .toolCall: "wrench.and.screwdriver"
            case .fileEdit: "doc.badge.gearshape"
            case .testSummary: "checkmark.seal"
            case .commandOutput: "terminal"
            }
        }
    }

    public let id: Int
    public let kind: Kind
    public let title: String
    public let badge: String?
    public let subtitle: String?
    public let startLine: Int
    public let lines: [AnsiTerminalLine]
    public let defaultExpanded: Bool

    public init(
        id: Int,
        kind: Kind,
        title: String,
        badge: String? = nil,
        subtitle: String? = nil,
        startLine: Int,
        lines: [AnsiTerminalLine],
        defaultExpanded: Bool = false
    ) {
        self.id = id
        self.kind = kind
        self.title = title
        self.badge = badge
        self.subtitle = subtitle
        self.startLine = startLine
        self.lines = lines
        self.defaultExpanded = defaultExpanded
    }
}

public enum AnsiCleanItem: Identifiable, Sendable, Equatable {
    case block(AnsiCleanBlock)
    case card(AnsiCleanCard)

    public var id: String {
        switch self {
        case .block(let block): "block-\(block.id)-\(block.startLine)"
        case .card(let card): "card-\(card.id)-\(card.startLine)"
        }
    }
}

// MARK: - Fast ANSI SGR + OSC 7501 Parser

public enum AnsiParser {
    private struct SGRState: Equatable {
        var foreground: Color?
        var background: Color?
        var isBold = false
        var isDim = false
        var isItalic = false
        var isUnderline = false

        mutating func reset() {
            foreground = nil
            background = nil
            isBold = false
            isDim = false
            isItalic = false
            isUnderline = false
        }
    }

    private enum EscapeOutcome {
        case osc(String)
        case sgr([Int])
        case ignored
    }

    /// Strips OSC sequences (including Rex `OSC 7501`), CSI escape sequences, and control characters to plain text.
    public static func stripANSI(_ raw: String) -> String {
        let normalized = normalizeCarriageReturns(raw)
        let scalars = Array(normalized.unicodeScalars)
        var out = String.UnicodeScalarView()
        out.reserveCapacity(scalars.count)

        var i = 0
        while i < scalars.count {
            let s = scalars[i]
            if s.value == 0x1B {
                i = advancePastEscape(scalars: scalars, from: i).nextIndex
                continue
            }
            if s.value == 0x07 || s.value == 0x08 {
                i += 1
                continue
            }
            out.append(s)
            i += 1
        }
        return String(out)
    }

    /// Extracts any embedded Rex `OSC 7501` status signals while returning clean stripped text.
    public static func parseOsc7501(_ raw: String) -> (signals: [ParsedOsc7501Signal], strippedText: String) {
        let normalized = normalizeCarriageReturns(raw)
        let scalars = Array(normalized.unicodeScalars)
        var out = String.UnicodeScalarView()
        out.reserveCapacity(scalars.count)
        var signals: [ParsedOsc7501Signal] = []

        var i = 0
        while i < scalars.count {
            let s = scalars[i]
            if s.value == 0x1B {
                let step = advancePastEscape(scalars: scalars, from: i)
                if case .osc(let oscBody) = step.outcome,
                   let parsed = decodeOsc7501Body(oscBody)
                {
                    signals.append(parsed)
                }
                i = step.nextIndex
                continue
            }
            if s.value == 0x07 {
                i += 1
                continue
            }
            out.append(s)
            i += 1
        }
        return (signals, String(out))
    }

    /// Parses raw PTY output into an `AttributedString` with ANSI SGR styling and OSC/control sequences stripped.
    public static func parseAttributed(
        _ raw: String,
        palette: AnsiTerminalPalette = .dark,
        fontSize: CGFloat = 12.5
    ) -> AttributedString {
        let normalized = normalizeCarriageReturns(raw)
        var state = SGRState()
        return parseSegment(normalized, state: &state, palette: palette, fontSize: fontSize)
    }

    /// Parses raw PTY output into line-indexed styled `AnsiTerminalLine` entries for crisp line-numbered rendering.
    public static func parseLines(
        _ raw: String,
        palette: AnsiTerminalPalette = .dark,
        fontSize: CGFloat = 12.5,
        maxLines: Int = 2000
    ) -> [AnsiTerminalLine] {
        guard !raw.isEmpty else { return [] }
        let normalized = normalizeCarriageReturns(raw)
        var rawLines = normalized.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let droppedPrefix: Int
        if rawLines.count > maxLines {
            droppedPrefix = rawLines.count - maxLines
            rawLines = Array(rawLines.suffix(maxLines))
        } else {
            droppedPrefix = 0
        }

        var state = SGRState()
        var result: [AnsiTerminalLine] = []
        result.reserveCapacity(rawLines.count)

        for (offset, rawLine) in rawLines.enumerated() {
            let (styled, plain) = parseLineWithState(
                rawLine,
                state: &state,
                palette: palette,
                fontSize: fontSize
            )
            let number = droppedPrefix + offset + 1
            result.append(
                AnsiTerminalLine(
                    id: number,
                    lineNumber: number,
                    plainText: plain,
                    attributed: styled
                )
            )
        }
        return result
    }

    /// Filters noisy shell prompt echoes & blank control lines into crisp, scannable output blocks for Clean mode.
    public static func parseCleanBlocks(
        _ raw: String,
        palette: AnsiTerminalPalette = .dark,
        fontSize: CGFloat = 13,
        maxLines: Int = 2000
    ) -> [AnsiCleanBlock] {
        let allLines = parseLines(raw, palette: palette, fontSize: fontSize, maxLines: maxLines)
        guard !allLines.isEmpty else { return [] }

        var blocks: [AnsiCleanBlock] = []
        var buffer: [AnsiTerminalLine] = []
        var blockId = 0

        func flushBuffer() {
            guard !buffer.isEmpty else { return }
            let kind = classifyBlock(buffer)
            blocks.append(
                AnsiCleanBlock(
                    id: blockId,
                    kind: kind,
                    startLine: buffer[0].lineNumber,
                    lines: buffer
                )
            )
            blockId += 1
            buffer.removeAll(keepingCapacity: true)
        }

        for line in allLines {
            let trimmed = line.plainText.trimmingCharacters(in: .whitespacesAndNewlines)

            // Blank line separates output blocks cleanly
            if trimmed.isEmpty {
                flushBuffer()
                continue
            }

            // Skip noisy shell login/init/bare prompt echoes
            if isShellNoiseLine(trimmed) {
                flushBuffer()
                continue
            }

            // Command invocation starts a distinct crisp command block
            if isCommandPromptLine(trimmed) {
                flushBuffer()
                blocks.append(
                    AnsiCleanBlock(
                        id: blockId,
                        kind: .command,
                        startLine: line.lineNumber,
                        lines: [line]
                    )
                )
                blockId += 1
                continue
            }

            // Keep single-line highlighted status markers crisp
            if let singleStatus = singleLineStatusKind(trimmed), buffer.isEmpty {
                blocks.append(
                    AnsiCleanBlock(
                        id: blockId,
                        kind: singleStatus,
                        startLine: line.lineNumber,
                        lines: [line]
                    )
                )
                blockId += 1
                continue
            }

            buffer.append(line)
        }
        flushBuffer()
        return blocks
    }

    /// Parses raw PTY output into T3 Code-style structured items: collapsible tool-call, file-edit, test-summary, and command-output cards alongside crisp prose/status blocks.
    public static func parseCleanItems(
        _ raw: String,
        palette: AnsiTerminalPalette = .dark,
        fontSize: CGFloat = 13,
        maxLines: Int = 2000
    ) -> [AnsiCleanItem] {
        let blocks = parseCleanBlocks(raw, palette: palette, fontSize: fontSize, maxLines: maxLines)
        guard !blocks.isEmpty else { return [] }

        var items: [AnsiCleanItem] = []
        var nextCardId = 0
        var idx = 0

        while idx < blocks.count {
            let block = blocks[idx]

            // 1. Command + immediately following output / test block -> grouped collapsible card
            if block.kind == .command, let cmdLine = block.lines.first {
                let cmdText = cleanedCommandTitle(cmdLine.plainText)
                if idx + 1 < blocks.count {
                    let next = blocks[idx + 1]
                    if next.kind == .output || next.kind == .statusSuccess || next.kind == .statusWarning || next.kind == .statusError {
                        let combined = [cmdLine] + next.lines
                        if isTestSummaryLines(next.lines) {
                            let badge = extractTestSummaryBadge(next.lines)
                            items.append(.card(AnsiCleanCard(
                                id: nextCardId,
                                kind: .testSummary,
                                title: cmdText,
                                badge: badge,
                                subtitle: next.lines.first?.plainText.trimmingCharacters(in: .whitespacesAndNewlines),
                                startLine: cmdLine.lineNumber,
                                lines: combined,
                                defaultExpanded: hasFailureMarker(next.lines) || next.lines.count <= 2
                            )))
                            nextCardId += 1
                            idx += 2
                            continue
                        }
                        if isFileEditLines(next.lines) {
                            items.append(.card(AnsiCleanCard(
                                id: nextCardId,
                                kind: .fileEdit,
                                title: cmdText,
                                badge: extractDiffCountBadge(next.lines) ?? "Diff",
                                subtitle: "\(next.lines.count) line\(next.lines.count == 1 ? "" : "s")",
                                startLine: cmdLine.lineNumber,
                                lines: combined,
                                defaultExpanded: next.lines.count <= 3
                            )))
                            nextCardId += 1
                            idx += 2
                            continue
                        }
                        if next.lines.count >= 2 {
                            items.append(.card(AnsiCleanCard(
                                id: nextCardId,
                                kind: .commandOutput,
                                title: cmdText,
                                badge: "\(next.lines.count) lines",
                                subtitle: next.lines.first?.plainText.trimmingCharacters(in: .whitespacesAndNewlines),
                                startLine: cmdLine.lineNumber,
                                lines: combined,
                                defaultExpanded: next.lines.count <= 3
                            )))
                            nextCardId += 1
                            idx += 2
                            continue
                        }
                    }
                }
                items.append(.block(block))
                idx += 1
                continue
            }

            // 2. Output / status blocks may contain tool calls, file edits, or test summaries
            if let structured = splitStructuredOutputBlock(block, startingCardId: &nextCardId) {
                items.append(contentsOf: structured)
            } else {
                items.append(.block(block))
            }
            idx += 1
        }

        return items
    }

    private static func splitStructuredOutputBlock(
        _ block: AnsiCleanBlock,
        startingCardId: inout Int
    ) -> [AnsiCleanItem]? {
        let lines = block.lines
        guard !lines.isEmpty else { return nil }

        // Whole block is a file edit / diff
        if isFileEditLines(lines) {
            let first = lines[0].plainText.trimmingCharacters(in: .whitespacesAndNewlines)
            let title = extractFileEditTitle(from: lines) ?? first
            let badge = extractDiffCountBadge(lines) ?? "Edit"
            let card = AnsiCleanCard(
                id: startingCardId,
                kind: .fileEdit,
                title: title,
                badge: badge,
                subtitle: "\(lines.count) line\(lines.count == 1 ? "" : "s")",
                startLine: block.startLine,
                lines: lines,
                defaultExpanded: lines.count <= 3
            )
            startingCardId += 1
            return [.card(card)]
        }

        // Whole block is a test summary
        if isTestSummaryLines(lines) && (lines.count >= 2 || block.kind == .output) {
            let first = lines[0].plainText.trimmingCharacters(in: .whitespacesAndNewlines)
            let card = AnsiCleanCard(
                id: startingCardId,
                kind: .testSummary,
                title: first,
                badge: extractTestSummaryBadge(lines),
                subtitle: lines.count > 1 ? "\(lines.count) lines" : nil,
                startLine: block.startLine,
                lines: lines,
                defaultExpanded: hasFailureMarker(lines) || lines.count <= 2
            )
            startingCardId += 1
            return [.card(card)]
        }

        // Scan line-by-line for embedded tool calls (e.g. "● Read(Models.swift)\n  ⎿ Read 120 lines")
        guard lines.contains(where: { parseToolCallHeader($0.plainText) != nil }) else {
            return nil
        }

        var result: [AnsiCleanItem] = []
        var looseLines: [AnsiTerminalLine] = []
        var subBlockOffset = 0

        func flushLoose() {
            guard !looseLines.isEmpty else { return }
            result.append(.block(AnsiCleanBlock(
                id: block.id * 1000 + subBlockOffset,
                kind: classifyBlock(looseLines),
                startLine: looseLines[0].lineNumber,
                lines: looseLines
            )))
            subBlockOffset += 1
            looseLines.removeAll(keepingCapacity: true)
        }

        var i = 0
        while i < lines.count {
            if let tool = parseToolCallHeader(lines[i].plainText) {
                flushLoose()
                var cardLines: [AnsiTerminalLine] = [lines[i]]
                var j = i + 1
                while j < lines.count {
                    let candidate = lines[j].plainText
                    if parseToolCallHeader(candidate) != nil {
                        break
                    }
                    if isToolContinuationLine(candidate) {
                        cardLines.append(lines[j])
                        j += 1
                    } else {
                        break
                    }
                }
                let subtitle: String? = cardLines.count > 1
                    ? cardLines[1].plainText
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                        .trimmingCharacters(in: CharacterSet(charactersIn: "⎿│├└ "))
                    : nil
                let card = AnsiCleanCard(
                    id: startingCardId,
                    kind: tool.isFileEdit ? .fileEdit : .toolCall,
                    title: tool.title,
                    badge: tool.badge,
                    subtitle: subtitle?.isEmpty == true ? nil : subtitle,
                    startLine: lines[i].lineNumber,
                    lines: cardLines,
                    defaultExpanded: false
                )
                startingCardId += 1
                result.append(.card(card))
                i = j
            } else {
                looseLines.append(lines[i])
                i += 1
            }
        }
        flushLoose()
        return result
    }

    private struct ParsedToolHeader {
        let title: String
        let badge: String
        let isFileEdit: Bool
    }

    private static let knownToolNames: Set<String> = [
        "read", "edit", "write", "multiedit", "update", "bash", "run",
        "grep", "glob", "search", "find", "list", "webfetch", "websearch",
        "notebookedit", "task", "todowrite", "apply_patch", "exec_command",
    ]

    private static func parseToolCallHeader(_ rawLine: String) -> ParsedToolHeader? {
        let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        var candidate = trimmed
        var hadMarker = false
        for prefix in ["● ", "⏺ ", "▸ ", "⚡ ", "⚙ ", "[tool] ", "Tool: ", "Calling "] {
            if candidate.hasPrefix(prefix) {
                candidate = String(candidate.dropFirst(prefix.count)).trimmingCharacters(in: .whitespaces)
                hadMarker = true
                break
            }
        }

        // Match ToolName(...) or mcp__server__tool(...)
        if let openParen = candidate.firstIndex(of: "("), openParen > candidate.startIndex {
            let toolName = String(candidate[..<openParen]).trimmingCharacters(in: .whitespaces)
            let lower = toolName.lowercased()
            if knownToolNames.contains(lower) || lower.hasPrefix("mcp__") || (hadMarker && toolName.count <= 32 && !toolName.contains(" ")) {
                let badge: String = lower.hasPrefix("mcp__") ? "MCP" : toolName
                let isEdit = lower == "edit" || lower == "write" || lower == "multiedit" || lower == "update" || lower == "apply_patch"
                return ParsedToolHeader(title: candidate, badge: badge, isFileEdit: isEdit)
            }
        }

        if hadMarker {
            let firstWord = candidate.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
            let lower = firstWord.lowercased()
            if knownToolNames.contains(lower) || lower.hasPrefix("mcp__") {
                let isEdit = lower == "edit" || lower == "write" || lower == "update"
                return ParsedToolHeader(title: candidate, badge: firstWord, isFileEdit: isEdit)
            }
        }

        return nil
    }

    private static func isToolContinuationLine(_ rawLine: String) -> Bool {
        if rawLine.hasPrefix("  ") || rawLine.hasPrefix("\t") {
            return true
        }
        let trimmed = rawLine.trimmingCharacters(in: .whitespaces)
        return trimmed.hasPrefix("⎿") || trimmed.hasPrefix("│") || trimmed.hasPrefix("├") || trimmed.hasPrefix("└")
    }

    private static func isFileEditLines(_ lines: [AnsiTerminalLine]) -> Bool {
        guard !lines.isEmpty else { return false }
        let first = lines[0].plainText.trimmingCharacters(in: .whitespacesAndNewlines)
        if first.hasPrefix("diff --git ") || first.hasPrefix("+++ b/") || first.hasPrefix("@@ -") {
            return true
        }
        if first.hasPrefix("Updated ") || first.hasPrefix("Modified ") || first.hasPrefix("Created ") || first.hasPrefix("Patched ") {
            if first.contains("/") || first.contains(".") {
                return true
            }
        }
        let diffMarkerCount = lines.filter { line in
            let p = line.plainText
            return p.hasPrefix("+") || p.hasPrefix("-") || p.hasPrefix("@@ ")
        }.count
        return lines.count >= 3 && diffMarkerCount >= 2 && lines.contains(where: { $0.plainText.hasPrefix("@@ ") })
    }

    private static func extractFileEditTitle(from lines: [AnsiTerminalLine]) -> String? {
        for line in lines {
            let t = line.plainText.trimmingCharacters(in: .whitespacesAndNewlines)
            if t.hasPrefix("diff --git ") {
                let parts = t.split(separator: " ")
                if parts.count >= 4 {
                    let b = String(parts[3])
                    return b.hasPrefix("b/") ? String(b.dropFirst(2)) : b
                }
            }
            if t.hasPrefix("+++ b/") {
                return String(t.dropFirst("+++ b/".count))
            }
            if t.hasPrefix("Updated ") || t.hasPrefix("Modified ") || t.hasPrefix("Created ") {
                return t
            }
        }
        return nil
    }

    private static func extractDiffCountBadge(_ lines: [AnsiTerminalLine]) -> String? {
        var adds = 0
        var dels = 0
        for line in lines {
            let p = line.plainText
            if p.hasPrefix("+") && !p.hasPrefix("+++") {
                adds += 1
            } else if p.hasPrefix("-") && !p.hasPrefix("---") {
                dels += 1
            }
        }
        guard adds > 0 || dels > 0 else { return nil }
        return "+\(adds) -\(dels)"
    }

    private static func isTestSummaryLines(_ lines: [AnsiTerminalLine]) -> Bool {
        guard !lines.isEmpty else { return false }
        for line in lines {
            let trimmed = line.plainText.trimmingCharacters(in: .whitespacesAndNewlines)
            let lower = trimmed.lowercased()
            if trimmed.hasPrefix("Test Suite ")
                || trimmed.hasPrefix("✓ Suite ")
                || trimmed.hasPrefix("✓ Test run ")
                || trimmed.hasPrefix("PASS ")
                || trimmed.hasPrefix("FAIL ")
                || lower.hasPrefix("test files ")
                || lower.hasPrefix("tests ")
                || (lower.contains("tests passed") && (trimmed.hasPrefix("✓") || trimmed.hasPrefix("✔")))
                || (lower.contains("passed") && lower.contains("failed"))
            {
                return true
            }
        }
        return false
    }

    private static func hasFailureMarker(_ lines: [AnsiTerminalLine]) -> Bool {
        lines.contains { line in
            let t = line.plainText.trimmingCharacters(in: .whitespacesAndNewlines)
            let lower = t.lowercased()
            return t.hasPrefix("✗") || t.hasPrefix("✖") || t.hasPrefix("FAIL ") || (lower.contains("failed") && !lower.contains("0 failed") && !lower.contains("0 failures"))
        }
    }

    private static func extractTestSummaryBadge(_ lines: [AnsiTerminalLine]) -> String {
        hasFailureMarker(lines) ? "Failed" : "Passed"
    }

    private static func cleanedCommandTitle(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let after = stripShellPromptPrefix(trimmed), !after.isEmpty {
            return "$ \(after)"
        }
        return trimmed
    }

    /// Returns `true` if a plain terminal line is shell init/bootstrap/escape noise that Clean mode should omit.
    public static func isCleanModeNoiseLine(_ rawLine: String) -> Bool {
        let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return true }
        return isShellNoiseLine(trimmed)
    }

    private static func isShellNoiseLine(_ trimmed: String) -> Bool {
        // Bare prompt indicators & zsh partial-line '%' markers
        if trimmed == "%" || trimmed == "$" || trimmed == "#" || trimmed == ">"
            || trimmed == "❯" || trimmed == "➜" || trimmed == "»" || trimmed == "λ" || trimmed == "›"
        {
            return true
        }

        // macOS login & interactive shell session restore banners
        if trimmed.hasPrefix("Last login:")
            || trimmed.hasPrefix("Restored session:")
            || trimmed == "Saving session..."
            || trimmed == "...copying shared history..."
            || trimmed.hasPrefix("...saving history...")
            || trimmed == "...completed."
            || trimmed.hasPrefix("Deleting expired sessions...")
        {
            return true
        }

        if trimmed.hasPrefix("The default interactive shell is now zsh")
            || trimmed.hasPrefix("To update your account to use zsh")
            || trimmed.hasPrefix("For more details, please visit https://support.apple.com/")
        {
            return true
        }

        // Oh-My-Zsh update & init banners
        let lower = trimmed.lowercased()
        if lower.hasPrefix("[oh-my-zsh]")
            || lower == "would you like to update? [y/n]"
            || lower == "[y/n]"
            || lower.hasPrefix("updating oh my zsh")
            || lower.hasPrefix("upgrade_oh_my_zsh")
            || (lower.contains("oh-my-zsh") && (lower.contains("time to update") || lower.contains("disable_auto_update")))
        {
            return true
        }

        // Echoed escape / control sequence noise (e.g. ^[[?2004h, [?2004l, ^C, ]7501;...)
        if isEchoedEscapeNoise(trimmed) {
            return true
        }

        // Raw PTY / shell bootstrap commands (standalone or after minimal $, ❯, › prefix)
        if isShellBootstrapCommand(trimmed) {
            return true
        }
        if trimmed.hasPrefix("$ ") || trimmed.hasPrefix("❯ ") || trimmed.hasPrefix("› ") {
            let after = String(trimmed.dropFirst(2)).trimmingCharacters(in: .whitespaces)
            if after.isEmpty || isShellBootstrapCommand(after) || isEchoedEscapeNoise(after) {
                return true
            }
        }

        // Prompt-prefixed lines: bare prompts, prompt + bootstrap noise, or prompt + echoed escape noise
        if let afterPrompt = stripShellPromptPrefix(trimmed) {
            if afterPrompt.isEmpty
                || isShellBootstrapCommand(afterPrompt)
                || isEchoedEscapeNoise(afterPrompt)
            {
                return true
            }
        }

        // Pure separator noise of repeated box or control chars only
        if trimmed.allSatisfy({ $0 == "─" || $0 == "━" || $0 == "═" || $0 == "-" }) && trimmed.count >= 16 {
            return true
        }
        return false
    }

    private static func isShellBootstrapCommand(_ trimmed: String) -> Bool {
        if trimmed == "stty -echo"
            || trimmed == "stty echo"
            || trimmed == "stty raw"
            || trimmed == "stty sane"
            || trimmed == "stty -icanon"
            || trimmed == "stty icanon"
            || trimmed == "stty size"
        {
            return true
        }
        if trimmed.hasPrefix("stty ") {
            let args = trimmed.dropFirst("stty ".count).split(whereSeparator: \.isWhitespace)
            let sttyFlags: Set<String> = [
                "-echo", "echo", "raw", "-raw", "sane", "icanon", "-icanon",
                "isig", "-isig", "ixon", "-ixon", "icrnl", "-icrnl", "opost", "-opost",
                "rows", "cols", "columns", "erase", "kill", "intr", "eof", "size",
            ]
            if !args.isEmpty, args.allSatisfy({ tok in
                sttyFlags.contains(String(tok)) || Int(tok) != nil || tok.hasPrefix("^")
            }) {
                return true
            }
        }
        if trimmed.hasPrefix("export PS1=")
            || trimmed.hasPrefix("export PROMPT=")
            || trimmed.hasPrefix("export RPROMPT=")
            || trimmed.hasPrefix("export PROMPT_COMMAND=")
            || trimmed.hasPrefix("PROMPT_COMMAND=")
            || trimmed.hasPrefix("unset PROMPT_COMMAND")
            || trimmed.hasPrefix("unsetopt PROMPT_SP")
            || trimmed.hasPrefix("setopt PROMPT_SUBST")
            || trimmed.hasPrefix("printf '\\e]7501;")
            || trimmed.hasPrefix("printf \"\\e]7501;")
            || trimmed.hasPrefix("printf '\\033]7501;")
            || trimmed.hasPrefix("printf \"\\033]7501;")
        {
            return true
        }
        return false
    }

    /// Detects lines composed solely of echoed escape / control noise (e.g. `^[[?2004h`, `[?2004l`, `^C`, `^[[0m`, `]7501;...`).
    private static func isEchoedEscapeNoise(_ trimmed: String) -> Bool {
        let chars = Array(trimmed)
        guard !chars.isEmpty else { return false }

        // Bare OSC payload echo (ESC missing): ]7501;..., ]133;..., ]1337;..., ]0;..., ]7;file://...
        if trimmed.hasPrefix("]7501;")
            || trimmed.hasPrefix("]133;")
            || trimmed.hasPrefix("]1337;")
            || trimmed.hasPrefix("]0;")
            || trimmed.hasPrefix("]7;file://")
        {
            return true
        }

        // Echoed Device Attributes (DA1/DA2) response e.g. "1;2c", "0;276;0c", "?1;2c"
        if trimmed.hasSuffix("c") && trimmed.count <= 20 {
            let core = trimmed.dropLast()
            if core.contains(";"), core.allSatisfy({ $0.isNumber || $0 == ";" || $0 == "?" || $0 == ">" }) {
                return true
            }
        }

        var i = 0
        var matchedToken = false
        while i < chars.count {
            if chars[i].isWhitespace {
                i += 1
                continue
            }

            // Caret-escaped sequences: ^[[... , ^[]... , ^C / ^D / ^M / ^G / ^[
            if chars[i] == "^", i + 1 < chars.count {
                let next = chars[i + 1]
                // ^[[ CSI sequence
                if next == "[", i + 2 < chars.count, chars[i + 2] == "[" {
                    var j = i + 3
                    while j < chars.count {
                        let c = chars[j]
                        if let ascii = c.asciiValue, ascii >= 0x40 && ascii <= 0x7E {
                            j += 1
                            break
                        }
                        if c.isNumber || c == ";" || c == "?" || c == ">" || c == "<" || c == "=" || c == ":" {
                            j += 1
                        } else {
                            return false
                        }
                    }
                    matchedToken = true
                    i = j
                    continue
                }
                // ^[] OSC sequence up to ^G or ^[\ or end
                if next == "[", i + 2 < chars.count, chars[i + 2] == "]" {
                    var j = i + 3
                    while j < chars.count {
                        if chars[j] == "^", j + 1 < chars.count, chars[j + 1] == "G" {
                            j += 2
                            break
                        }
                        if chars[j] == "^", j + 2 < chars.count, chars[j + 1] == "[", chars[j + 2] == "\\" {
                            j += 3
                            break
                        }
                        j += 1
                    }
                    matchedToken = true
                    i = j
                    continue
                }
                // Single caret control char: ^C, ^D, ^M, ^G, ^H, ^Z, ^[, etc.
                if let ascii = next.asciiValue, (ascii >= 0x40 && ascii <= 0x5F) {
                    matchedToken = true
                    i += 2
                    continue
                }
                return false
            }

            // Unescaped CSI bracketed echo (ESC dropped): [?2004h, [?2004l, [?25l, [0m, [2K, [1;32m
            if chars[i] == "[", i + 1 < chars.count {
                if chars[i + 1] == "?" {
                    var j = i + 2
                    var sawParam = false
                    while j < chars.count, chars[j].isNumber || chars[j] == ";" {
                        sawParam = true
                        j += 1
                    }
                    if sawParam, j < chars.count, chars[j].isLetter {
                        matchedToken = true
                        i = j + 1
                        continue
                    }
                    return false
                }
                var j = i + 1
                var sawDigit = false
                while j < chars.count, chars[j].isNumber || chars[j] == ";" {
                    if chars[j].isNumber { sawDigit = true }
                    j += 1
                }
                if sawDigit, j < chars.count, "mKJHABCDEFG".contains(chars[j]) {
                    matchedToken = true
                    i = j + 1
                    continue
                }
                return false
            }

            return false
        }

        return matchedToken
    }

    /// If `trimmed` begins with a recognized interactive shell prompt, returns the trailing command text (or `""` if bare).
    private static func stripShellPromptPrefix(_ trimmed: String) -> String? {
        // 1. Oh-My-Zsh robbyrussell / arrow prompt: "➜  vibemux git:(main) ✗ [cmd]"
        if trimmed.hasPrefix("➜ ") || trimmed.hasPrefix("➜\t") {
            let rest = trimmed.dropFirst().trimmingCharacters(in: .whitespaces)
            let tokens = rest.split(whereSeparator: \.isWhitespace)
            if tokens.isEmpty { return "" }
            // Must look like a short path/dir token (not prose starting with an arrow)
            var idx = 1
            if idx < tokens.count, tokens[idx].hasPrefix("git:("), tokens[idx].hasSuffix(")") {
                idx += 1
                if idx < tokens.count, ["✗", "✓", "⚡", "*", "+"].contains(String(tokens[idx])) {
                    idx += 1
                }
                return tokens[idx...].joined(separator: " ")
            }
            if tokens.count == 1 {
                let first = String(tokens[0])
                if first == "~" || first == "/" || !first.contains(".") || first.hasPrefix("~/") || first.hasPrefix("/") {
                    return ""
                }
            }
            return nil
        }

        // 2. Classic bash/zsh/sh versioned prompt: "bash-5.2$ [cmd]", "zsh-5.9% [cmd]"
        for prefix in ["bash-", "zsh-", "sh-"] {
            if trimmed.hasPrefix(prefix) {
                let afterPrefix = trimmed.dropFirst(prefix.count)
                if let sepIdx = afterPrefix.firstIndex(where: { $0 == "$" || $0 == "%" || $0 == "#" }) {
                    let versionPart = afterPrefix[..<sepIdx]
                    if !versionPart.isEmpty, versionPart.allSatisfy({ $0.isNumber || $0 == "." }) {
                        let after = afterPrefix[afterPrefix.index(after: sepIdx)...]
                        if after.isEmpty || after.first == " " {
                            return after.trimmingCharacters(in: .whitespaces)
                        }
                    }
                }
            }
        }

        // 3. Standard user@host / ~/path / (venv) / starship prompts ending with %, $, #, or ❯
        for marker in [" %", " $", " #", " ❯"] {
            if let range = trimmed.range(of: marker) {
                let head = String(trimmed[..<range.lowerBound])
                let tail = String(trimmed[range.upperBound...])
                guard head.count <= 96, tail.isEmpty || tail.hasPrefix(" ") else { continue }
                let looksLikePrompt = head.contains("@")
                    || head.hasPrefix("~")
                    || head.hasPrefix("/")
                    || head.hasPrefix("[")
                    || head.hasPrefix("(")
                    || head.contains("")
                if looksLikePrompt {
                    return tail.trimmingCharacters(in: .whitespaces)
                }
            }
        }

        // 4. macOS default bash prompt: "MacBook-Pro:vibemux nubs$ [cmd]"
        if let dollarIdx = trimmed.firstIndex(of: "$") {
            let head = String(trimmed[..<dollarIdx])
            let tail = String(trimmed[trimmed.index(after: dollarIdx)...])
            if head.count <= 72,
               head.contains(":"),
               !head.contains("://"),
               head.contains(" "),
               tail.isEmpty || tail.hasPrefix(" ")
            {
                return tail.trimmingCharacters(in: .whitespaces)
            }
        }

        return nil
    }

    private static func isCommandPromptLine(_ trimmed: String) -> Bool {
        if (trimmed.hasPrefix("$ ") || trimmed.hasPrefix("❯ ") || trimmed.hasPrefix("› ")) && trimmed.count > 2 {
            let after = String(trimmed.dropFirst(2)).trimmingCharacters(in: .whitespaces)
            return !after.isEmpty && !isShellBootstrapCommand(after) && !isEchoedEscapeNoise(after)
        }
        if let afterPrompt = stripShellPromptPrefix(trimmed) {
            return !afterPrompt.isEmpty && !isShellBootstrapCommand(afterPrompt) && !isEchoedEscapeNoise(afterPrompt)
        }
        return false
    }

    private static func singleLineStatusKind(_ trimmed: String) -> AnsiCleanBlock.Kind? {
        guard trimmed.count <= 140 else { return nil }
        let lower = trimmed.lowercased()
        if trimmed.hasPrefix("✓") || trimmed.hasPrefix("✔") || trimmed.hasPrefix("PASS ") || lower.hasPrefix("ok:") {
            return .statusSuccess
        }
        if trimmed.hasPrefix("⚠") || lower.hasPrefix("warn:") || lower.hasPrefix("warning:") {
            return .statusWarning
        }
        if trimmed.hasPrefix("✗") || trimmed.hasPrefix("✖") || trimmed.hasPrefix("FAIL ") || lower.hasPrefix("error:") {
            return .statusError
        }
        return nil
    }

    private static func classifyBlock(_ lines: [AnsiTerminalLine]) -> AnsiCleanBlock.Kind {
        if lines.count == 1, let first = lines.first {
            let trimmed = first.plainText.trimmingCharacters(in: .whitespacesAndNewlines)
            if let status = singleLineStatusKind(trimmed) {
                return status
            }
        }
        return .output
    }

    // MARK: - Internal Engine

    private static func parseSegment(
        _ input: String,
        state: inout SGRState,
        palette: AnsiTerminalPalette,
        fontSize: CGFloat
    ) -> AttributedString {
        parseLineWithState(input, state: &state, palette: palette, fontSize: fontSize).0
    }

    private static func parseLineWithState(
        _ input: String,
        state: inout SGRState,
        palette: AnsiTerminalPalette,
        fontSize: CGFloat
    ) -> (AttributedString, String) {
        let scalars = Array(input.unicodeScalars)
        var result = AttributedString()
        var plainAll = String.UnicodeScalarView()
        var chunk = String.UnicodeScalarView()

        func flushChunk() {
            guard !chunk.isEmpty else { return }
            let text = String(chunk)
            chunk.removeAll(keepingCapacity: true)
            var attr = AttributedString(text)
            applyStyle(state: state, to: &attr, palette: palette, fontSize: fontSize)
            result.append(attr)
        }

        var i = 0
        while i < scalars.count {
            let s = scalars[i]
            if s.value == 0x1B {
                flushChunk()
                let step = advancePastEscape(scalars: scalars, from: i)
                if case .sgr(let codes) = step.outcome {
                    applySGRCodes(codes, to: &state, palette: palette)
                }
                i = step.nextIndex
                continue
            }
            if s.value == 0x07 || s.value == 0x08 {
                i += 1
                continue
            }
            chunk.append(s)
            plainAll.append(s)
            i += 1
        }
        flushChunk()
        return (result, String(plainAll))
    }

    private static func applyStyle(
        state: SGRState,
        to attr: inout AttributedString,
        palette: AnsiTerminalPalette,
        fontSize: CGFloat
    ) {
        let baseFG = state.foreground ?? palette.defaultForeground
        attr.foregroundColor = state.isDim ? baseFG.opacity(0.58) : baseFG
        if let bg = state.background {
            attr.backgroundColor = bg
        }
        var font = Font.system(size: fontSize, weight: state.isBold ? .semibold : .regular, design: .monospaced)
        if state.isItalic {
            font = font.italic()
        }
        attr.font = font
        if state.isUnderline {
            attr.underlineStyle = .single
        }
    }

    /// Consumes an ESC sequence starting at `index` and returns the next scalar index and parsed outcome.
    private static func advancePastEscape(
        scalars: [Unicode.Scalar],
        from index: Int
    ) -> (nextIndex: Int, outcome: EscapeOutcome) {
        let next = index + 1
        guard next < scalars.count else { return (scalars.count, .ignored) }
        let intro = scalars[next]

        // OSC: ESC ] ... (BEL | ESC \)
        if intro == "]" {
            var j = next + 1
            var body = String.UnicodeScalarView()
            while j < scalars.count {
                if scalars[j].value == 0x07 {
                    return (j + 1, .osc(String(body)))
                }
                if scalars[j].value == 0x1B, j + 1 < scalars.count, scalars[j + 1] == "\\" {
                    return (j + 2, .osc(String(body)))
                }
                body.append(scalars[j])
                j += 1
            }
            return (scalars.count, .osc(String(body)))
        }

        // CSI: ESC [ params finalByte (0x40..0x7E)
        if intro == "[" {
            var j = next + 1
            var params = String.UnicodeScalarView()
            while j < scalars.count {
                let v = scalars[j].value
                if v >= 0x40 && v <= 0x7E {
                    let finalChar = scalars[j]
                    if finalChar == "m" {
                        let paramStr = String(params)
                        let codes = paramStr.isEmpty
                            ? [0]
                            : paramStr.split(separator: ";", omittingEmptySubsequences: false).map { Int($0) ?? 0 }
                        return (j + 1, .sgr(codes))
                    }
                    return (j + 1, .ignored)
                }
                params.append(scalars[j])
                j += 1
            }
            return (scalars.count, .ignored)
        }

        // DCS / APC / PM / SOS: ESC (P | _ | ^ | X) ... ESC \
        if intro == "P" || intro == "_" || intro == "^" || intro == "X" {
            var j = next + 1
            while j < scalars.count {
                if scalars[j].value == 0x1B, j + 1 < scalars.count, scalars[j + 1] == "\\" {
                    return (j + 2, .ignored)
                }
                j += 1
            }
            return (scalars.count, .ignored)
        }

        // Two-byte or charset escape (e.g. ESC ( B)
        if intro == "(" || intro == ")" || intro == "*" || intro == "+" {
            return (min(next + 2, scalars.count), .ignored)
        }
        return (min(next + 1, scalars.count), .ignored)
    }

    private static func applySGRCodes(_ codes: [Int], to state: inout SGRState, palette: AnsiTerminalPalette) {
        var idx = 0
        while idx < codes.count {
            let code = codes[idx]
            switch code {
            case 0:
                state.reset()
            case 1:
                state.isBold = true
            case 2:
                state.isDim = true
            case 3:
                state.isItalic = true
            case 4:
                state.isUnderline = true
            case 22:
                state.isBold = false
                state.isDim = false
            case 23:
                state.isItalic = false
            case 24:
                state.isUnderline = false
            case 30 ... 37:
                state.foreground = palette.standard[code - 30]
            case 39:
                state.foreground = nil
            case 40 ... 47:
                state.background = palette.standard[code - 40]
            case 49:
                state.background = nil
            case 90 ... 97:
                state.foreground = palette.bright[code - 90]
            case 100 ... 107:
                state.background = palette.bright[code - 100]
            case 38:
                if idx + 2 < codes.count, codes[idx + 1] == 5 {
                    state.foreground = palette.color256(min(max(codes[idx + 2], 0), 255))
                    idx += 2
                } else if idx + 4 < codes.count, codes[idx + 1] == 2 {
                    let r = Double(min(max(codes[idx + 2], 0), 255)) / 255.0
                    let g = Double(min(max(codes[idx + 3], 0), 255)) / 255.0
                    let b = Double(min(max(codes[idx + 4], 0), 255)) / 255.0
                    state.foreground = Color(red: r, green: g, blue: b)
                    idx += 4
                }
            case 48:
                if idx + 2 < codes.count, codes[idx + 1] == 5 {
                    state.background = palette.color256(min(max(codes[idx + 2], 0), 255))
                    idx += 2
                } else if idx + 4 < codes.count, codes[idx + 1] == 2 {
                    let r = Double(min(max(codes[idx + 2], 0), 255)) / 255.0
                    let g = Double(min(max(codes[idx + 3], 0), 255)) / 255.0
                    let b = Double(min(max(codes[idx + 4], 0), 255)) / 255.0
                    state.background = Color(red: r, green: g, blue: b)
                    idx += 4
                }
            default:
                break
            }
            idx += 1
        }
    }

    private static func decodeOsc7501Body(_ body: String) -> ParsedOsc7501Signal? {
        guard body.hasPrefix("7501;") else { return nil }
        let payload = String(body.dropFirst("7501;".count))
        let parts = payload.split(separator: ";")
        var rawState: String?
        var rawMessage: String?

        for part in parts {
            let trimmed = part.trimmingCharacters(in: .whitespaces)
            if let eq = trimmed.firstIndex(of: "=") {
                let key = trimmed[..<eq].trimmingCharacters(in: .whitespaces).lowercased()
                let value = String(trimmed[trimmed.index(after: eq)...]).trimmingCharacters(in: .whitespaces)
                if key == "state" {
                    rawState = value
                } else if key == "msg" || key == "message" {
                    rawMessage = value
                } else if key == "msg_b64" {
                    var b64 = value
                        .replacingOccurrences(of: "-", with: "+")
                        .replacingOccurrences(of: "_", with: "/")
                    let rem = b64.count % 4
                    if rem > 0 { b64 += String(repeating: "=", count: 4 - rem) }
                    if let data = Data(base64Encoded: b64), let decoded = String(data: data, encoding: .utf8) {
                        rawMessage = decoded
                    }
                }
            } else if rawState == nil {
                rawState = trimmed
            }
        }

        guard let rawState else { return nil }
        let state: Osc7501State
        switch rawState.lowercased() {
        case "idle", "clear": state = .idle
        case "working": state = .working
        case "blocked", "error", "failed": state = .blocked
        case "done", "finished": state = .done
        default: return nil
        }
        return ParsedOsc7501Signal(state: state, message: rawMessage)
    }

    private static func normalizeCarriageReturns(_ raw: String) -> String {
        let crlfNormalized = raw.replacingOccurrences(of: "\r\n", with: "\n")
        guard crlfNormalized.contains("\r") else { return crlfNormalized }
        return crlfNormalized
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { line -> String in
                let parts = line.split(separator: "\r", omittingEmptySubsequences: false)
                return String(parts.last ?? "")
            }
            .joined(separator: "\n")
    }
}
