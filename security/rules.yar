rule Suspicious_Dynamic_Execution
{
    meta:
        description = "Potential dynamic code execution in a web project"
        severity = "high"
    strings:
        $eval = /\\beval\\s*\\(/ ascii nocase
        $exec = /\\bexec\\s*\\(/ ascii nocase
        $php_eval = /\\bassert\\s*\\(/ ascii nocase
    condition:
        any of them
}

rule Suspicious_Decode_And_Execute
{
    meta:
        description = "Potential encoded payload decoding primitive"
        severity = "medium"
    strings:
        $b64 = "base64_decode(" ascii nocase
        $atob = "atob(" ascii nocase
        $fromchar = "fromCharCode(" ascii nocase
    condition:
        any of them
}

rule Suspicious_System_Command
{
    meta:
        description = "Potential shell command execution primitive"
        severity = "high"
    strings:
        $system = /\\b(?:system|shell_exec|passthru)\\s*\\(/ ascii nocase
        $popen = "subprocess.Popen(" ascii nocase
        $child = "child_process.exec(" ascii nocase
    condition:
        any of them
}
