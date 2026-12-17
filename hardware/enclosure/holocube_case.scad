// HOLOCUBE enclosure v2: ESP32-S3 SuperMini + ST7789 1.54" + 30 mm beam-splitter cube, passive cooling.
// Units: mm. Axes: x = left -> right, y = back (USB-C) -> front (viewer), z = up.
//
// Layout
//   Front: the cube, the side the viewer faces. A touch sensor sits behind the plain front wall.
//   Back:  USB-C and the hot-air exhaust.
//   Air:   cool air enters the floor grille under the ESP32, rises through the heatsink fins,
//          and leaves through the slots high on the back wall, just under the LCD.
//   Stack: floor -> ESP32 + heatsink -> LCD on four posts -> lid with cube collar.
//          One screw type everywhere: M2.5 self-tapping into printed pilot holes.
//          Lid screws go through the lid and the LCD holes into the top of the posts; the lid rests on
//          the walls and holds the LCD down by its glass. Brass standoffs screw into the bottom of the
//          same posts from below, and the fan into four bosses in the floor.
//
// Open in OpenSCAD and use Window > Customizer to switch views.
// Export: openscad -D 'part="base"' -o base.stl holocube_case.scad

/* [Chế độ] */
view = "assembly"; // [assembly:Assembly, exploded:Exploded View, part:Individual Part, section:Cross Section, plate:Print Layout, electronics:Electronics Only]
// Used by Individual Part.
single_part = "base"; // [base:Base, lid:Lid]
// Gap between layers in Exploded View.
explode = 18; // [0:2:50]
// Cross Section: cut along x (side view) or along y (front view).
section_axis = "x"; // [x:Side (cut left-right), y:Front (cut back-front)]
// Cross Section: where to cut, % of the case.
section_at = 50; // [0:100]
// Show the boards and cube in Assembly, Exploded View and Cross Section.
show_electronics = true;
// Show the optional 30 mm fan and brass standoffs under the case.
show_fan = false;
show_standoffs = false;

/* [Đáy: quạt và cọc đồng] */
// Optional 30 x 30 x 10 fan under the floor, screwed from inside the case.
fan_size = 30.0;
fan_t = 10.0;
fan_hole_pitch = 24.0;
// Fixed threaded bosses inside the floor: the fan screws on from below without opening the case.
// The back bosses sit beside the ESP32, so their diameter is capped by that gap.
fan_boss_d = 5.4;
fan_boss_h = 4.5;     // Above the floor: with the floor, 6.5 mm of thread.
// Fan centre from the back outer edge. Kept forward so the fan clears the back feet.
fan_y = 25.0;
foot_d = 9.0;
foot_h = 2.0;
// Male-female M2.5 standoff, hex 5: the hex body sits in a recess in the foot so it cannot turn.
standoff_af = 5.0;
standoff_seat = 1.5;
// Body length with the fan fitted (fan + intake gap), male thread range.
standoff_len = 15;
standoff_thread = [5, 6];

/* [Print] */
wall = 2.0;
floor_t = 2.0;
lid_t = 2.0;
fit = 0.3;            // Clearance around the boards and the cube.
$fn = 40;

/* [ST7789 1.54" module, vendor drawing: check with calipers] */
lcd_pcb = [32.0, 43.7];
lcd_pcb_t = 1.1;
lcd_glass_h = 1.5;            // Glass top above the PCB top.
lcd_aa_center_y = 22.0;       // Centre of the lit 27.72 mm square, from the header edge of the PCB.
lcd_hole_inset = [2.7, 2.2];  // Hole centres from the PCB sides and ends.
lcd_screw_clear = 2.9;        // M2.5 screw passes freely through the lid.
csk_d = 5.2;                  // Countersink top diameter in the lid.
/* [Vít M2.5 tự cắt ren vào nhựa] */
// Pilot for the LCD posts and the fan bosses. Raise to 2.3 if screws are too hard to drive, lower to 2.1 if they strip.
screw_pilot = 2.2;
post_d = 6.6;
min_thread = 5.0;             // Shortest acceptable thread engagement in plastic.

/* [ESP32-S3 SuperMini, USB-C on the back edge] */
esp = [18.2, 23.2];
esp_h = 4.4;                  // PCB + USB-C.
esp_pcb_t = 1.0;
// Front hold-down: two corner blocks whose lips overhang the PCB front edge. Keep lip_over short of the
// last pin pads (about 0.65 mm from the front edge on a SuperMini).
lip_over = 0.6;
lip_w = 3.5;                  // How far each lip reaches in from the board corner.
esp_lift = 0.0;               // Raise the board on rails if wires are soldered underneath.
esp_chip_y = 13.0;            // Chip centre from the USB edge.

/* [Thông gió và USB-C] */
// Opening for the cable plug's overmold (width, height), centred on the connector.
usb_plug = [13.0, 7.5];
// 45° lead-in on the outside so a plug finds the port by feel.
usb_chamfer = 0.8;
// Vertical exhaust slots high on the walls, under the LCD.
vent_w = 1.6;
vent_pitch = 3.0;

/* [Heatsink 9 x 9 x 5] */
chip_top = 1.9;               // PCB + package.
heatsink = [9.0, 5.5];        // Size, height including thermal tape.
heatsink_air = 4.0;           // Free air between the fins and the LCD.

/* [Cube] */
cube_size = 30.0;
collar_h = 3.0;               // Back and side walls only; the front stays open so nothing hides the image.
collar_t = 1.6;
// Crush ribs inside the collar: they grip the cube so it cannot rattle. Raise if the cube is still loose.
cube_rib = 0.4;               // How far each rib stands out from the collar wall.

/* [Ghép nắp] */
// Tongue on the wall top, groove under the lid: hides the seam and keeps the lid aligned.
tongue_w = 0.8;               // On the inner half of the wall.
tongue_h = 0.8;
tongue_fit = 0.15;            // Groove clearance on each side and above the tongue.
lcd_glass_gap = 0.2;          // Glass top to lid underside. Raise if the lid will not sit flat without screws.

/* [Space] */
side_gap = 1.2;               // Around the LCD PCB, for wires.

/* [Hidden] */
part = "";   // Command-line export: base, lid, plate.

// Derived sizes.
inner = [lcd_pcb[0] + 2 * side_gap, lcd_pcb[1] + 2 * side_gap];
outer = [inner[0] + 2 * wall, inner[1] + 2 * wall];
post_h = esp_lift + max(esp_h + 6, chip_top + heatsink[1] + heatsink_air);   // Floor top to LCD PCB underside.
inner_h = post_h + lcd_pcb_t + lcd_glass_h + lcd_glass_gap;                 // Floor top to lid underside.
base_h = floor_t + inner_h;
lcd_gap = inner_h - post_h - lcd_pcb_t;   // LCD PCB top to lid underside, open at the screw holes.
// Countersunk screw length (head included): at least min_thread into the post, short of the standoff tip
// coming up the same pilot hole from below. Longest standard length that fits.
standoff_tip = -foot_h + standoff_seat + standoff_thread[1];   // Highest male-thread end, z from the floor bottom.
bolt_min = lid_t + lcd_gap + lcd_pcb_t + min_thread;
bolt_max = base_h + lid_t - (standoff_tip + 0.3);
bolt_fits = [for (l = [8, 10, 12, 14, 16, 18, 20]) if (l >= bolt_min && l <= bolt_max) l];
bolt_len = bolt_fits[len(bolt_fits) - 1];
lcd_origin = [side_gap, side_gap];
cube_center = [inner[0] / 2, lcd_origin[1] + lcd_aa_center_y];
esp_origin = [(inner[0] - esp[0]) / 2, 0.2];
chip = [esp_origin[0] + esp[0] / 2, esp_origin[1] + esp_chip_y];   // Inner coordinates.

function lcd_holes() = [for (x = [lcd_hole_inset[0], lcd_pcb[0] - lcd_hole_inset[0]],
                             y = [lcd_hole_inset[1], lcd_pcb[1] - lcd_hole_inset[1]]) [lcd_origin[0] + x, lcd_origin[1] + y]];

fan_c = [outer[0] / 2, fan_y];   // Outer coordinates.
function fan_holes() = [for (x = [-1, 1], y = [-1, 1]) [fan_c[0] + x * fan_hole_pitch / 2, fan_c[1] + y * fan_hole_pitch / 2]];

// Open grille: hub, two rings and four spokes keep fingers out of the blades.
module fan_grille() {
  difference() {
    cylinder(d = fan_size - 2, h = 20, center = true);
    cylinder(d = 6, h = 21, center = true);
    for (r = [9, 15]) difference() {
      cylinder(r = r / 2 + 0.8 + r / 4, h = 21, center = true);
      cylinder(r = r / 2 - 0.8 + r / 4, h = 22, center = true);
    }
    for (a = [45, 135]) rotate([0, 0, a]) cube([fan_size, 1.6, 21], center = true);
  }
}

module rounded_box(size, r = 2) {
  hull() for (x = [r, size[0] - r], y = [r, size[1] - r]) translate([x, y, 0]) cylinder(r = r, h = size[2]);
}

// Vertical rounded slots through a wall lying in the local x-z plane, centred on x = 0.
module wall_slots(n, z0, z1) {
  for (i = [0 : n - 1]) translate([(i - (n - 1) / 2) * vent_pitch, 0, 0]) hull()
    for (z = [z0 + vent_w / 2, z1 - vent_w / 2]) translate([0, 0, z]) rotate([90, 0, 0]) cylinder(d = vent_w, h = 10, center = true);
}

usb_zc = floor_t + esp_lift + esp_pcb_t + 1.6;   // Connector centre height.
vent_top = floor_t + post_h - 0.6;                // Just under the LCD PCB.

// Plug opening along -y, with the lead-in chamfer on the outer face (y = 0).
// Clipped 1.2 mm above the case bottom so a solid strip stays under it.
module usb_opening() {
  intersection() {
    translate([0, -5, 1.2]) cube([outer[0], 20, base_h]);
    usb_opening_raw();
  }
}
module usb_opening_raw() {
  translate([wall + inner[0] / 2, 0, usb_zc]) rotate([90, 0, 0]) hull() for (s = [-1, 1])
    translate([s * (usb_plug[0] - usb_plug[1]) / 2, 0, 0]) {
      translate([0, 0, -wall - 1]) cylinder(d = usb_plug[1], h = wall + 2);
      translate([0, 0, -usb_chamfer]) cylinder(d1 = usb_plug[1], d2 = usb_plug[1] + 2 * usb_chamfer, h = usb_chamfer + 0.01);
      cylinder(d = usb_plug[1] + 2 * usb_chamfer, h = 1);
    }
}

module base() {
  difference() {
    union() {
      rounded_box([outer[0], outer[1], base_h]);
      // Tongue round the wall top, on its inner half.
      translate([0, 0, base_h - 0.01]) difference() {
        translate([wall - tongue_w, wall - tongue_w, 0]) cube([inner[0] + 2 * tongue_w, inner[1] + 2 * tongue_w, tongue_h + 0.01]);
        translate([wall, wall, -1]) cube([inner[0], inner[1], tongue_h + 2]);
      }
      for (p = lcd_holes()) translate([wall + p[0], wall + p[1], -foot_h]) cylinder(d = foot_d, h = foot_h + 0.01);  // Feet under the posts.
    }
    translate([wall, wall, floor_t]) cube([inner[0], inner[1], inner_h + 1]);
    // Intake: round grille matching a 30 mm fan, with its four screw holes. Works with or without the fan.
    translate([fan_c[0], fan_c[1], 0]) fan_grille();
    for (p = fan_holes()) translate([p[0], p[1], -1]) cylinder(d = screw_pilot, h = floor_t + 2);
    translate([fan_c[0] + fan_size / 2 - 1.5, fan_c[1], -1]) cylinder(d = 4, h = floor_t + 2);  // Fan wires, beside the frame edge.
    post_cuts();
    // Air path: in through the floor grille, up past the heatsink, out of slots high on the walls
    // where hot air collects under the LCD. Side walls carry most of it, beside the heatsink and
    // clear of the corner posts.
    side_y0 = wall + lcd_holes()[0][1] + 3.3 + 2.5;
    side_n = floor((outer[1] - 2 * side_y0) / vent_pitch) + 1;
    for (x = [wall / 2, outer[0] - wall / 2]) translate([x, outer[1] / 2, 0]) rotate([0, 0, 90])
      wall_slots(side_n, floor_t + 3, vent_top);
    // Back wall: a short row above the plug opening.
    back_z0 = usb_zc + usb_plug[1] / 2 + usb_chamfer + 1.0;
    if (vent_top - back_z0 >= vent_w + 0.6)
      translate([outer[0] / 2, wall / 2, 0]) wall_slots(floor((usb_plug[0] + 2 * usb_chamfer) / vent_pitch), back_z0, vent_top);
    usb_opening();
  }
  // ESP32 locating corners, plus rails under the middle when the board is raised.
  translate([wall + esp_origin[0], wall + esp_origin[1], floor_t]) {
    // Back corners: side guides. The back wall and the USB-C sitting in its opening hold the back end.
    for (x = [-1.2, esp[0] + fit]) translate([x, 0, 0]) cube([1.2, 4.0, esp_lift + 1.2]);
    if (esp_lift > 0) for (s = [-1, 1]) translate([esp[0] / 2 + s * 3.5 - 0.6, 1, 0]) cube([1.2, esp[1] - 1, esp_lift]);
    // Front corners: stop blocks with a lip over the PCB. Tilt the board, slide its front edge under
    // the lips, then lower the USB end. The blocks start at the floor bottom and fill the grille under them.
    lip_z = esp_lift + esp_pcb_t + 0.2;
    lip_top = lip_z + 1.2;
    for (side = [0, 1]) {
      x0 = side == 0 ? -1.2 : esp[0] + fit - lip_w;
      translate([x0, esp[1] + fit, -floor_t]) cube([lip_w + 1.2, 2.0, floor_t + lip_top]);
      translate([x0, esp[1] - lip_over, lip_z]) cube([lip_w + 1.2, lip_over + fit + 0.01, lip_top - lip_z]);
    }
  }
  // LCD posts.
  // Fan bosses: M2.5 screws come up through the fan and cut their thread here.
  for (p = fan_holes()) translate([p[0], p[1], floor_t]) difference() {
    cylinder(d = fan_boss_d, h = fan_boss_h);
    translate([0, 0, -1]) cylinder(d = screw_pilot, h = fan_boss_h + 2);
  }
  // Solid posts with one pilot hole: lid screw from the top, standoff from the bottom.
  difference() {
    for (p = lcd_holes()) translate([wall + p[0], wall + p[1], floor_t]) cylinder(d = post_d, h = post_h);
    post_cuts();
  }
}

module post_cuts() {
  for (p = lcd_holes()) translate([wall + p[0], wall + p[1], 0]) {
    translate([0, 0, -foot_h - 1]) cylinder(d = screw_pilot, h = foot_h + floor_t + post_h + 2);
    translate([0, 0, -foot_h - 1]) cylinder(d = (standoff_af + 0.2) / cos(30), h = standoff_seat + 1, $fn = 6);
  }
}

module lid() {
  window = cube_size + 2 * fit;
  wc = [wall + cube_center[0], wall + cube_center[1]];   // Window centre.
  difference() {
    union() {
      rounded_box([outer[0], outer[1], lid_t]);
      translate([wc[0] - window / 2 - collar_t, wc[1] - window / 2 - collar_t, 0])
        cube([window + 2 * collar_t, window + 2 * collar_t, lid_t + collar_h]);
    }
    // The cube drops through and rests on the LCD glass.
    translate([wc[0] - window / 2, wc[1] - window / 2, -1]) cube([window, window, lid_t + collar_h + 2]);
    // No front collar wall: it would cover the bottom of the cube's front face, where the image shows.
    translate([wc[0] - window / 2 - collar_t - 1, wc[1] + window / 2 - 0.01, lid_t])
      cube([window + 2 * collar_t + 2, collar_t + 1, collar_h + 1]);
    // Countersunk M2.5 holes over the LCD posts.
    for (p = lcd_holes()) translate([wall + p[0], wall + p[1], -1]) {
      cylinder(d = lcd_screw_clear, h = lid_t + 2);
      // 90° cone, 5.2 at the top: DIN 965 (head 4.7) and DIN 7991 (head 5.0) both sit flush or just below.
      translate([0, 0, 1 + lid_t - (csk_d - lcd_screw_clear) / 2]) cylinder(d1 = lcd_screw_clear, d2 = csk_d, h = (csk_d - lcd_screw_clear) / 2 + 0.01);
    }
    // Finger notches in the left and right collar walls to lift the cube out.
    for (s = [-1, 1]) translate([wc[0] + s * (window / 2 + collar_t / 2), wc[1], lid_t + collar_h])
      cube([collar_t + 2, 10, 2 * (collar_h - 1.5)], center = true);
    // Groove for the base tongue. It prints face down as a short bridge.
    translate([0, 0, -1]) difference() {
      translate([wall - tongue_w - tongue_fit, wall - tongue_w - tongue_fit, 0])
        cube([inner[0] + 2 * (tongue_w + tongue_fit), inner[1] + 2 * (tongue_w + tongue_fit), 1 + tongue_h + tongue_fit]);
      translate([wall + tongue_fit, wall + tongue_fit, -1]) cube([inner[0] - 2 * tongue_fit, inner[1] - 2 * tongue_fit, tongue_h + 4]);
    }
  }
  // Crush ribs: two on each side wall (clear of the finger notches), two on the back wall.
  // Each tapers at the top so the cube finds its way in.
  rib_h = lid_t + collar_h;
  for (s = [-1, 1], dy = [-9, 9])
    translate([wc[0] + s * (window / 2 + 0.6 - cube_rib), wc[1] + dy, 0]) rib(rib_h);
  for (dx = [-8, 8])
    translate([wc[0] + dx, wc[1] - window / 2 - 0.6 + cube_rib, 0]) rib(rib_h);
}

module rib(h) {
  cylinder(r = 0.6, h = h - 1.0);
  translate([0, 0, h - 1.0]) cylinder(r1 = 0.6, r2 = 0.2, h = 1.0);
}

// ---------- Electronics (approximate models, for viewing only) ----------
lcd_z = floor_t + post_h;   // LCD PCB underside.

module esp32() {
  translate([wall + esp_origin[0], wall + esp_origin[1], floor_t + esp_lift]) {
    color("#1b1b1b") difference() {
      cube([esp[0], esp[1], 1.0]);
      for (i = [0 : 7], x = [0.9, esp[0] - 0.9]) translate([x, 4 + i * 2.54, -1]) cylinder(d = 0.9, h = 3);
    }
    color("#bbb") translate([esp[0] / 2 - 4.5, -0.6, 1.0]) cube([9.0, 7.4, 3.2]);   // USB-C.
    color("#444") translate([esp[0] / 2 - 3.5, esp_chip_y - 3.5, 1.0]) cube([7, 7, 0.9]);  // ESP32-S3.
  }
  // Heatsink with fins running back to front.
  color("#c33") translate([wall + chip[0] - heatsink[0] / 2, wall + chip[1] - heatsink[0] / 2, floor_t + esp_lift + chip_top]) {
    cube([heatsink[0], heatsink[0], 1.2]);
    for (i = [0 : 4]) translate([i * (heatsink[0] - 1) / 4, 0, 0]) cube([1, heatsink[0], heatsink[1]]);
  }
}

module lcd() {
  translate([wall, wall, lcd_z]) {
    color("#1e5bb8") difference() {
      translate([lcd_origin[0], lcd_origin[1], 0]) cube([lcd_pcb[0], lcd_pcb[1], lcd_pcb_t]);
      for (p = lcd_holes()) translate([p[0], p[1], -1]) cylinder(d = 2.8, h = 3);
    }
    // Glass and the lit area, centred on the active area.
    color("#111") translate([cube_center[0] - 31.5 / 2, cube_center[1] - 31.07 / 2, lcd_pcb_t]) cube([31.5, 31.07, lcd_glass_h - 0.05]);
    color("#2a6") translate([cube_center[0] - 27.72 / 2, cube_center[1] - 27.72 / 2, lcd_pcb_t + lcd_glass_h - 0.05]) cube([27.72, 27.72, 0.05]);
    // Header pins under the back edge.
    color("#d4af37") for (i = [0 : 7]) translate([lcd_origin[0] + lcd_pcb[0] / 2 - 8.9 + i * 2.54, lcd_origin[1] + 2.2, -2.6]) cube([0.6, 0.6, 2.6]);
  }
}

module cube_prism() {
  color("#9cf", 0.35) translate([wall + cube_center[0] - cube_size / 2, wall + cube_center[1] - cube_size / 2, lcd_z + lcd_pcb_t + lcd_glass_h])
    cube(cube_size);
}

module fan_model() {
  color("#2b2b2b") translate([fan_c[0] - fan_size / 2, fan_c[1] - fan_size / 2, -fan_t]) difference() {
    cube([fan_size, fan_size, fan_t]);
    translate([fan_size / 2, fan_size / 2, -1]) cylinder(d = fan_size - 2, h = fan_t + 2);
    for (p = fan_holes()) translate([p[0] - fan_c[0] + fan_size / 2, p[1] - fan_c[1] + fan_size / 2, -1]) cylinder(d = 3.2, h = fan_t + 2);
  }
  color("#444") translate([fan_c[0], fan_c[1], -fan_t]) cylinder(d = 12, h = fan_t);
  // M2.5 x 16 screws from below into the bosses.
  color("#aaa") for (p = fan_holes()) translate([p[0], p[1], -fan_t - 1.7]) {
    cylinder(d = 4.5, h = 1.7);
    cylinder(d = 2.5, h = 1.7 + 16);
  }
}

// M2.5 male-female standoffs: hex body in the foot recess, male thread up into the post.
module standoffs() {
  color("#c8a23c") for (p = lcd_holes()) translate([wall + p[0], wall + p[1], -foot_h + standoff_seat]) {
    translate([0, 0, -standoff_len]) cylinder(d = standoff_af / cos(30), h = standoff_len, $fn = 6);
    cylinder(d = 2.5, h = standoff_thread[1]);
  }
}

// Lid screws from the top into the posts.
module bolts(e = 0) {
  color("#aaa") for (p = lcd_holes()) translate([wall + p[0], wall + p[1], base_h + lid_t + 3 * e - bolt_len]) {
    cylinder(d = 2.5, h = bolt_len);
    translate([0, 0, bolt_len - 1.5]) cylinder(d1 = 2.5, d2 = 4.7, h = 1.5);
  }
}

module electronics(e = 0) {
  translate([0, 0, e]) esp32();
  translate([0, 0, 2 * e]) lcd();
  translate([0, 0, 4 * e]) cube_prism();
  if (show_fan) translate([0, 0, -e]) fan_model();
  if (show_standoffs) translate([0, 0, -2 * e]) standoffs();
}

module assembled(e = 0) {
  color("#333") base();
  translate([0, 0, base_h + 3 * e]) color("#555") lid();
  if (show_electronics) {
    electronics(e);
    bolts(e);
  }
}

module print_layout() {   // Every part on one bed, in print orientation.
  base();
  translate([outer[0] + 5, 0, 0]) lid();
}

module section() {
  // Remove the part of the case in front of the cut; sized to the model so the view stays framed.
  at = section_at / 100;
  span = [outer[0] + 2, outer[1] + 2, base_h + lid_t + cube_size + 10];
  difference() {
    assembled();
    if (section_axis == "x") translate([outer[0] * at, -1, -5]) cube(span);
    else translate([-1, outer[1] * at, -5]) cube(span);
  }
}
mode = part != "" ? part : view;
if (mode == "base") base();
else if (mode == "lid") lid();
else if (mode == "plate") print_layout();
else if (mode == "part") {
  if (single_part == "base") base();
  else lid();
}
else if (mode == "exploded") assembled(explode);
else if (mode == "section") section();
else if (mode == "electronics") electronics();
else assembled();
echo(str("Outer size: ", outer[0], " x ", outer[1], " x ", base_h + lid_t + collar_h, " mm without the cube, plus ", foot_h, " mm feet"));
echo(str("Lid screws: M2.5 countersunk x ", bolt_len, " (fits ", bolt_min, " to ", bolt_max, "), ",
          bolt_len - (lid_t + lcd_gap + lcd_pcb_t), " mm into the post"));
fan_boss_gap = (outer[0] - fan_hole_pitch) / 2 + fan_boss_d / 2;   // Back boss outer edge, x.
echo(str("Fan boss to ESP32 edge: ", wall + esp_origin[0] - fan_boss_gap, " mm"));
assert(wall + esp_origin[0] - fan_boss_gap >= 0.1, "Fan bosses hit the ESP32: reduce fan_boss_d.");
assert(len(bolt_fits) > 0, "No standard screw length fits: change min_thread or standoff_seat.");
echo(str("Standoff: M2.5 male-female hex ", standoff_af, ", thread ", standoff_thread[0], " to ", standoff_thread[1], " mm"));
