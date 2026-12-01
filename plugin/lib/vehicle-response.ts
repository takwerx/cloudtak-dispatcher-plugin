// Which vehicle a TAK-CAD "vehicle responding" entry is about (ops #1624). Pure, so
// plugin/test/vehicle-response.test.ts runs it with plain node.
//
// TAK-CAD answers getIncident with vehiclesResponding entries whose `vehicle` is the whole vehicle
// ({ uid, name, callsign, vehicleType, ... }) on TAK Server 5.8 with the TAK-CAD plugin (checked on a real
// box). The screen read `vehicle.vehicleUid`, which that answer does not have, so the Responding Vehicles list
// showed a blank name, Assign Responders showed every assigned vehicle unticked, and Save could never remove one.
// An older shape, { vehicleUid, assigned }, is still read.
export interface ResponseVehicle {
    uid?:        string;
    vehicleUid?: string;
    callsign?:   string;
    name?:       string;
    assigned?:   boolean;
}

// The uid of the vehicle, from either shape. '' when the entry names none.
export function responseVehicleUid(vehicle: ResponseVehicle | null | undefined): string {
    return vehicle?.uid || vehicle?.vehicleUid || '';
}

// What the screen shows for it: the callsign, else the name, else the uid.
export function responseVehicleLabel(vehicle: ResponseVehicle | null | undefined): string {
    return vehicle?.callsign || vehicle?.name || responseVehicleUid(vehicle);
}
