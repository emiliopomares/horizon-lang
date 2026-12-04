/**
 * Horizon.System.Id Module
 */
export const IdModule = {
    name: "Horizon.System.Id",
    aliases: ["Id"],
    namespacePrefixes: ["Horizon", "Horizon.System"],
    cppNamespaces: ["Horizon::System::Distributed"],
    cppRoot: "Horizon::System::Distributed",
    symbols: {
        "getLocalApp": { type: "function", cppName: "getLocalApp", returnType: "AppDescriptor" },
        "getNetworkApps": { type: "function", cppName: "getNetworkApps", returnType: "[AppDescriptor]" },
        "AppDescriptor": {
            type: "Struct",
            cppName: "AppDescriptor",
            properties: {
                "id": { type: "string" },
                "uuid": { type: "string" },
                "ports": { type: "[string]" },
                "groups": { type: "[string]" }
            }
        }
    }
};
