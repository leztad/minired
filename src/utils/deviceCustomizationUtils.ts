import { Device } from '../types';
import { resolveVendorByMac, isGenericVendor } from './macUtils';
import { CredentialsMap } from './cryptoStorage';

export interface CustomizationLookupSources {
  customNames: Record<string, string>;
  customVendors: Record<string, string>;
  customLocations: Record<string, string>;
  customCredentials: CredentialsMap;
  locationName: string;
}

/**
 * Resolves customized host name, vendor, physical location, and access credentials
 * for a list of devices by prioritizing MAC address matches over IP matches.
 */
export function applyDeviceCustomizations(
  devices: Device[],
  sources: CustomizationLookupSources
): Device[] {
  const { customNames, customVendors, customLocations, customCredentials, locationName } = sources;

  return devices.map((d) => {
    const hasMac = Boolean(d.mac && d.mac !== '—');

    const customName =
      hasMac && customNames[d.mac] !== undefined ? customNames[d.mac] : customNames[d.ip];

    const customVendor =
      hasMac && customVendors[d.mac] !== undefined ? customVendors[d.mac] : customVendors[d.ip];

    const customLocation =
      hasMac && customLocations[d.mac] !== undefined
        ? customLocations[d.mac]
        : customLocations[d.ip];

    const customCred =
      hasMac && customCredentials[d.mac] !== undefined
        ? customCredentials[d.mac]
        : customCredentials[d.ip];

    const resolvedVendor = isGenericVendor(d.vendor)
      ? resolveVendorByMac(d.mac, d.host, d.ip)
      : d.vendor!;

    return {
      ...d,
      host: customName !== undefined ? customName : d.host,
      vendor: customVendor !== undefined ? customVendor : resolvedVendor,
      ubicacion:
        customLocation !== undefined ? customLocation : d.ubicacion || locationName || 'Sede Local',
      usuario: customCred?.usuario !== undefined ? customCred.usuario : d.usuario,
      clave: customCred?.clave !== undefined ? customCred.clave : d.clave
    };
  });
}

/**
 * Filters active audit devices based on the checklist's unchecked IDs.
 */
export function filterDevicesByChecklist(
  devices: Device[],
  uncheckedDeviceIds: Set<string>
): Device[] {
  return devices.filter(
    (d) => (d.estado === 'OK' || d.estado === 'Advertencia') && !uncheckedDeviceIds.has(d.id)
  );
}
