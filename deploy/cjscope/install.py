#!/usr/bin/python3 -I
"""LaTeX Workspace · 2026-12-20. CJScope fresh install only, no activation."""
import grp
import os
from pathlib import Path
import pwd
import secrets
import stat
import subprocess
import sys
import tempfile

BASE = Path('/opt/latex-workspace')
HERE = Path(__file__).absolute().parent
ETC = Path('/etc/latex-workspace')
STATE = Path('/var/lib/latex-workspace')
SYSTEM = Path('/etc/systemd/system')
USERS = ('lw-server', 'lw-postgres', 'lw-valkey')
PROGRAMS = {
    'server': ('node', 'tailscaled', 'cloudflared'),
    'compiler': ('tini', 'node'),
    'postgres': ('postgres', 'initdb', 'pg_ctl', 'pg_isready', 'psql'),
    'valkey': ('valkey-server',),
}
UNITS = tuple(f'latex-workspace-{name}.service' for name in (*PROGRAMS, 'net')) + (
    'latex-workspace.service', 'latex-workspace.socket', 'latex-workspace.target',
)
ENV = {'LANG': 'C', 'PATH': '/usr/sbin:/usr/bin:/sbin:/bin'}


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def run(*args):
    return subprocess.check_output(args, env=ENV, text=True)


def verify(local=False):
    version = int(run('systemd-analyze', '--version').split()[1])
    require(local or version == 259, 'Expected CJScope systemd 259')
    run('/bin/sh', '-n', HERE / 'init-db.sh')
    # verify checks command names against its *host*, even for RootDirectory.
    # An isolated manager fixture checks the unit graph without creating fake
    # executables on the host. Installation checks the real files separately.
    with tempfile.TemporaryDirectory(prefix='lw-verify-') as tmp:
        root = Path(tmp)
        units = root / 'etc/systemd/system'
        units.mkdir(parents=True)
        for name in ('basic', 'sysinit', 'multi-user', 'sockets', 'shutdown', 'local-fs'):
            (units / (name + '.target')).write_text('[Unit]\nDefaultDependencies=no\n')
        for exe in ('usr/bin/sleep', 'usr/lib/systemd/systemd-socket-proxyd', 'bin/sh',
                    'usr/local/bin/node', 'usr/local/bin/tini', 'usr/local/bin/postgres',
                    'usr/local/bin/valkey-server'):
            path = root / exe
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch(mode=0o755)
        for name in UNITS:
            text = (HERE / name).read_text()
            if name in {f'latex-workspace-{s}.service' for s in PROGRAMS}:
                network = ('RestrictAddressFamilies=AF_UNIX' if name == 'latex-workspace-compiler.service'
                           else 'JoinsNamespaceOf=latex-workspace-net.service')
                for key in ('PrivatePIDs=yes', 'PrivateNetwork=yes', 'MountAPIVFS=yes',
                            'NoNewPrivileges=yes', network):
                    require(key in text.splitlines(), f'{name}: missing {key}')
            if local and version < 257:
                text = text.replace('PrivatePIDs=yes\n', '')
            (units / name).write_text(text)
        run('systemd-analyze', f'--root={tmp}', '--generators=no', '--recursive-errors=no',
            'verify', *(SYSTEM / name for name in UNITS))
    if local and version < 257:
        print(f'Local systemd {version}: PrivatePIDs present but excluded from syntax fixture')
    print(f'Validated {len(UNITS)} units in isolation, systemd {version}')


def trusted(path, directory=False):
    st = path.lstat()
    kind = stat.S_ISDIR if directory else stat.S_ISREG
    require(kind(st.st_mode) and st.st_uid == st.st_gid == 0 and not st.st_mode & 0o022,
            f'Unsafe owner, permissions or file type: {path}')


def preflight():
    require(os.geteuid() == 0 and sys.flags.isolated and HERE == BASE / 'cjscope',
            'Requires isolated Python and the reviewed CJScope root-owned installer')
    require(os.uname().nodename == os.environ.get('LW_EXPECTED_HOST') and os.uname().machine == 'x86_64',
            'Wrong target host')
    require(Path('/proc/1/comm').read_text().strip() == 'systemd', 'Missing systemd manager')
    for ns in ('net', 'pid', 'mnt', 'ipc'):
        require(Path('/proc/1/ns', ns).exists(), f'Missing {ns} namespace')
    controllers = Path('/sys/fs/cgroup/cgroup.controllers').read_text().split()
    require({'cpu', 'memory', 'pids'} <= set(controllers), 'Missing cgroup v2 controllers')
    for path in (BASE.parent, BASE, HERE, BASE / 'rootfs', SYSTEM, ETC.parent, STATE.parent):
        trusted(path, True)
    require(not os.statvfs(STATE.parent).f_flag & os.ST_NOEXEC,
            'Biber requires an executable project cache under /var/lib')
    require(stat.S_IMODE(BASE.stat().st_mode) == 0o700, 'Release parent must be 0700')
    for name in (*UNITS, 'install.py', 'init-db.sh'):
        trusted(HERE / name)
    for exe in ('/usr/bin/sleep', '/usr/lib/systemd/systemd-socket-proxyd'):
        require(os.access(exe, os.X_OK), f'Missing host executable: {exe}')
    for service, programs in PROGRAMS.items():
        root = BASE / 'rootfs' / service
        for path in (root, root / 'usr', root / 'usr/local', root / 'usr/local/bin', root / 'etc'):
            trusted(path, True)
        require(root.stat().st_mode & 0o001, f'Image root must be traversable: {service}')
        for program in programs:
            path = root / 'usr/local/bin' / program
            trusted(path)
            require(path.stat().st_mode & 0o001 and not path.stat().st_mode & 0o6000,
                    f'Bad binary mode: {program}')
    for path in ('server/app/apps/server/src/index.ts', 'server/app/apps/web/dist/index.html',
                 'compiler/app/services/compiler/src/worker.ts'):
        entry = BASE / 'rootfs' / path
        require(entry.resolve(strict=True) == entry, f'Unexpected linked entry: {path}')
        trusted(entry)
    for service in ('postgres', 'compiler'):
        require((BASE / 'rootfs' / service / 'bin/sh').is_symlink() or
                (BASE / 'rootfs' / service / 'bin/sh').is_file(), f'Missing shell: {service}')
    for path in (ETC, STATE):
        require(not os.path.lexists(path), f'Refusing existing path: {path}')
    for location in run('systemd-analyze', 'unit-paths').splitlines():
        require(not any(Path(location).glob('latex-workspace*')), 'Existing unit or drop-in')
    require(not run('systemctl', 'list-units', '--all', '--no-legend', '--no-pager',
                    'latex-workspace*').strip(), 'Existing loaded unit')
    require(not run('ss', '-H', '-ltn', 'sport = :18690').strip(), 'Host port in use')
    for name in USERS:
        for lookup in (pwd.getpwnam, grp.getgrnam):
            try:
                lookup(name)
            except KeyError:
                continue
            raise SystemExit(f'Existing account or group: {name}')
    verify()


def create(path, text, mode=0o600):
    # O_EXCL prevents overwriting a managed file or following a dangling link.
    with path.open('x') as file:
        file.write(text)
        file.flush()
        os.fchmod(file.fileno(), mode)


def directory(path, uid, gid, mode):
    path.mkdir(mode=0o700)
    os.chown(path, uid, gid)
    path.chmod(mode)


def install():
    preflight()
    operator = os.environ.get('LW_OPERATOR')
    require(operator and operator not in USERS, 'Specify the management account')
    operator_uid = pwd.getpwnam(operator).pw_uid
    require(operator_uid >= 1000, 'Expected a non-system management account')
    os.umask(0o077)
    ETC.mkdir(mode=0o700)
    STATE.mkdir(mode=0o700)
    run('systemd-sysusers', '--inline', *(f'u {name} - "LaTeX Workspace" /nonexistent /usr/sbin/nologin'
                                        for name in USERS))
    ids = {}
    for name in USERS:
        account = pwd.getpwnam(name)
        uid, gid = account.pw_uid, account.pw_gid
        require(0 < uid < 1000 and 0 < gid < 1000 and uid != operator_uid
                and gid == grp.getgrnam(name).gr_gid and account.pw_shell == '/usr/sbin/nologin',
                'Unexpected service identity')
        short = name.removeprefix('lw-')
        ids[short] = (uid, gid)
        directory(STATE / short, uid, gid, 0o700)
        if short in ('postgres', 'server'):
            home = '/data' if short == 'server' else '/var/lib/postgresql'
            create(ETC / (short + '.passwd'),
                   'root:x:0:0:root:/root:/bin/false\n'
                   f'{short}:x:{uid}:{gid}:LaTeX Workspace:{home}:/bin/false\n', 0o644)
    uid, gid = ids['server']
    directory(STATE / 'queue', *ids['valkey'], 0o700)
    directory(STATE / 'server/projects', uid, gid, 0o700)
    directory(STATE / 'server/outputs', uid, gid, 0o711)
    directory(STATE / 'work', 0, 0, 0o711)
    db = secrets.token_hex(32)
    queue = secrets.token_hex(32)
    create(ETC / 'server.env', f'DATABASE_URL=postgres://coltex:{db}@127.0.0.1:5432/coltex\n'
           f'VALKEY_PASSWORD={queue}\n')
    create(ETC / 'compiler.env', f'COLTEX_UID={uid}\nCOLTEX_GID={gid}\nVALKEY_PASSWORD={queue}\n')
    create(ETC / 'valkey.conf', 'bind 127.0.0.1\nprotected-mode yes\nport 6379\ndir /data\n'
           'unixsocket /run/lwq/jobs.sock\nunixsocketperm 600\n'
           f'appendonly yes\nrequirepass {queue}\n')
    create(ETC / 'init.sql', "SET password_encryption = 'scram-sha-256';\n"
           f"CREATE ROLE coltex LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB PASSWORD '{db}';\n"
           "CREATE DATABASE coltex OWNER coltex;\n")
    create(ETC / 'init-db.sh', (HERE / 'init-db.sh').read_text(), 0o644)
    for unit in UNITS:
        create(SYSTEM / unit, (HERE / unit).read_text(), 0o644)
    run('systemctl', 'daemon-reload')
    print('Installed CJScope units. No activation, no setup user, host socket remains closed.')


if __name__ == '__main__':
    if sys.argv[1:] == ['--check']:
        verify(local=True)
    elif len(sys.argv) == 1:
        os.umask(0o022)
        install()
    else:
        raise SystemExit('Only --check or a fresh install with no arguments is supported')
