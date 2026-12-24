// Stand-in for CloudTAK's api/common/auth.ts, for the TAK-CAD route tests (ops #1201).
// is_connection copies the rule CloudTAK itself enforces (api/common/auth.ts, same on v13.45.0
// and v14.0.0): a system admin may use any connection; anyone else must be an agency admin for
// the connection's agency. The test sets who is calling in globalThis.__caller and the
// connection rows in globalThis.__connections.
export class Err extends Error {
    constructor(status, _cause, message) { super(message); this.status = status }
}

function caller() {
    const c = globalThis.__caller
    if (!c) throw new Err(401, null, 'Authentication Required')
    return c
}

export default class Auth {
    // globalThis.__isAuthCalls counts the sign-in checks a request makes (the test resets it per request).
    static async is_auth(_config, _req, _opts = {}) { globalThis.__isAuthCalls = (globalThis.__isAuthCalls ?? 0) + 1; return caller() }

    static async as_user(_config, _req, _opts = {}) { return caller() }

    // The access rule, shared by both signatures below.
    static async _connectionAccess(connectionid) {
        const auth = caller()
        const connection = globalThis.__connections[connectionid]
        if (!connection) throw new Err(404, null, 'Item Not Found')
        const profile = globalThis.__profiles[auth.email]
        if (profile.system_admin === true) return { connection, profile, auth }
        if (!connection.agency) throw new Err(401, null, 'Only a System Admin can access this connection')
        if (!profile.agency_admin) throw new Err(401, null, 'Only an Agency Admin admin or higher can access connections')
        if (!profile.agency_admin.includes(connection.agency)) throw new Err(401, null, `You are not an Agency Admin for Agency ${connection.agency}`)
        return { connection, profile, auth }
    }

    // The two shapes CloudTAK has shipped (ops #2663). The route picks its call by is_connection.length, so the
    // stand-ins keep the real lengths: 4 up to v14.21.0, 3 from v14.21.1 (the default value does not count).
    // A call in the wrong shape fails like the real one: old gets a number where it expects opts, new gets {} as
    // the connection id. globalThis.__isConnectionCalls records how each call arrived.
    static isConnectionOld = async function (config, req, opts, connectionid) {
        globalThis.__isConnectionCalls = [...(globalThis.__isConnectionCalls ?? []), { shape: 'old', opts, connectionid }]
        if (typeof connectionid !== 'number') throw new TypeError(`old is_connection(config, req, opts, connectionid): got connectionid ${JSON.stringify(connectionid)}`)
        return await Auth._connectionAccess(connectionid)
    }

    static isConnectionNew = async function (config, req, connectionid, bind = {}) {
        globalThis.__isConnectionCalls = [...(globalThis.__isConnectionCalls ?? []), { shape: 'new', connectionid, bind }]
        if (typeof connectionid !== 'number') throw new TypeError(`new is_connection(config, req, connectionid, bind): got connectionid ${JSON.stringify(connectionid)}`)
        return await Auth._connectionAccess(connectionid)
    }

    // CloudTAK's Auth.security (users only; from 14.10). Since 14.21.1 a route must declare it (ops #2663).
    // A test sets globalThis.__authHasSecurity = false to stand for a CloudTAK that has no such method.
    static get security() {
        return globalThis.__authHasSecurity === false ? undefined : (_opts = {}) => [{ bearerAuth: [] }]
    }

    // Default is the older shape; a test switches with globalThis.__isConnectionShape = 'old' | 'new'.
    static get is_connection() {
        return globalThis.__isConnectionShape === 'new' ? Auth.isConnectionNew : Auth.isConnectionOld
    }
}
