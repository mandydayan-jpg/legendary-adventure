"""Anchor points of the hands on every weapon, in the space of the weapon (metres, x right, y up, z back, origin on the bore above the trigger).
Values of the side R are for the mirrored weapon (x turned round), because a right hand is solved as a left hand.
box: region of the distance field, solid: hollows that count as filled. anchor: point on the weapon, touch: place on the hand that lies on it (along
the hand axis, towards the thumb, out of the palm). axis: from the wrist to the knuckles. thumb: where the thumb side of the hand points.
thumb_to: where the thumb itself points, thumb_at: where its pad lies. shoulders: shoulder joint when aiming and when the weapon is held lower."""

import math

# With the stock in the shoulder. Both are seen from the weapon.
RIGHT = [(-.12, -.09, .37), (-.085, -.09, .38)]
LEFT = [(-.20, -.15, .28), (-.255, -.10, .28)]
WEB, PALM = (.080, .050, .010), (.072, .004, .012)


def pistol_grip(top, trigger, half=.0135, lean=0.0, shoulders=RIGHT, **more):
    """Right hand on a grip under the weapon. top: (y, z) of the rear edge right below the receiver."""
    y, z = top
    return dict(dict(box=((-.065, y - .125, z - .15), (.065, y + .11, z + .085)), anchor=(0, y - .002, z - .002), touch=WEB, axis=(.10, -.02 - lean, -1), thumb=(.02, .97, -.12), thumb_to=(.05, -.35, -.93),
                     thumb_at=(half + .0045, y - .020, z - .040), trigger=trigger, wrap=.5, shoulders=shoulders, elbow=25), **more)


def fore_end(y, z, half, axis=(.80, .10, -.58), thumb=(-.5, .40, -.72), shoulders=LEFT, **more):
    """Left hand under the fore end. y: underside, half: half of its width."""
    return dict(dict(box=((-.10, y - .075, z - .15), (.10, y + .13, z + .13)), anchor=(-.004, y, z), touch=PALM, axis=axis, thumb=thumb, thumb_to=(.12, .2, -.97), thumb_at=(-half - .004, y + .039, z - .045), shoulders=shoulders, elbow=0), **more)


M4 = pistol_grip((-.048, .070), (0, -.066, -.0045), .011)
# Steering wheel in its own axes, solved for a hand on its left side. Angle of the anchor on the rim, 180 = straight to the left.
RIM, TUBE, LEAN, ANCHOR = .186, .0155, 25.0, 167.0


def rim(deg, inwards=0.0, front=0.0):
    """Point next to the middle line of the rim."""
    a = math.radians(deg)
    return math.cos(a) * (RIM - inwards), math.sin(a) * (RIM - inwards), front


# Upper arm of a man of 1.80 m from joint to joint. The arm of the body model is 27 mm shorter, which made it look stretched on the wheel.
UPPER = .291
# The elbow never gets straighter than this, degrees. Before that the shoulder comes forward.
BEND = 48
SHOULDER = (-.185, .165, .475)
POLE = (-.385, -.585, .425)

WHEEL = dict(box=((-.31, -.11, -.13), (-.05, .20, .15)), anchor=rim(ANCHOR, -.0140, .0062), touch=(.066, .008, .014), axis=(.12, .58, -.80), thumb=(-.10, .80, .58), thumb_to=(.22, .88, -.10), thumb_at=rim(146, .012, .0165),
             # The driver sits behind it. Shoulder and pole target of the elbow from the middle of the wheel in the axes of the car (x right, y up, z back).
             lean=LEAN, turns=(0, 30, -30, 60, -60), shoulders=[SHOULDER], pole=POLE, upper=UPPER, bend=BEND)

SPEC = {
    # The wheel is the same on both sides, so one hand is solved and the other one is its mirror image.
    'WHEEL': dict(parts=['wheel:pickup'], L=WHEEL, mirror=True),
    'M4': dict(parts=['m4:body', 'm4:mag', 'm4:iron'], R=M4, L=fore_end(-.033, -.200, .031, solid=[('tube', 0, 0, .0235, -.327, -.128)])),
    'M4_LAUNCHER': dict(parts=['m4:body', 'm4:mag', 'm4:iron', 'launcher:frame', 'launcher:tube'], R=M4, L=fore_end(-.093, -.262, .0275, solid=[('tube', 0, -.0655, .027, -.482, -.176), ('tube', 0, 0, .0235, -.327, -.128)])),
    'NEGEV': dict(parts=['negev:body', 'negev:mag', 'negev:cover'], R=pistol_grip((-.053, .054), (0, -.063, -.018), .015), L=fore_end(-.075, -.300, .029, solid=[('box', (-.024, -.074, -.395), (.024, -.01, -.205))])),
    'MAG': dict(parts=['mag:body', 'mag:mag', 'mag:cover'], R=pistol_grip((-.060, .066), (0, -.066, -.012), .015), L=fore_end(-.078, -.300, .027, solid=[('box', (-.026, -.077, -.42), (.026, -.032, -.225))])),
    'AK47': dict(parts=['red:AK47'], R=pistol_grip((-.046, .070), (0, -.046, -.008), .0125), L=fore_end(-.021, -.262, .015)),
    'CARLO': dict(parts=['red:CARLO'], R=pistol_grip((-.043, .058), (0, -.047, -.020), .014), L=fore_end(-.016, -.235, .016, solid=[('tube', 0, 0, .0155, -.33, -.17)])),
    'PISTOL': dict(parts=['red:PISTOL', 'red:PISTOL_SLIDE'], R=pistol_grip((-.030, .076), (0, -.036, -.004), .015, .1, [(-.17, -.16, .52), (-.12, -.14, .42)]),
                   L=dict(box=((-.09, -.15, -.10), (.09, .06, .16)), over='PISTOL_R', anchor=(-.016, -.060, .050), touch=(.060, .020, .012), axis=(.45, -.45, -.80), thumb=(-.15, .85, -.50), thumb_to=(.05, .1, -.99), thumb_at=(-.021, -.018, -.005),
                          shoulders=[(-.17, -.16, .52), (-.24, -.14, .42)], elbow=20)),
    'RPG': dict(parts=['red:RPG'], R=pistol_grip((-.060, .037), (0, -.064, -.020), .014, shoulders=[(-.06, -.11, .38), (-.06, -.13, .38)]),
                L=dict(box=((-.065, -.18, .04), (.065, .05, .28)), anchor=(0, -.060, .178), touch=WEB, axis=(.30, -.05, -.95), thumb=(.02, .97, -.12), thumb_to=(.05, -.30, -.95), thumb_at=(.0185, -.075, .135), shoulders=[(-.32, -.13, .36), (-.33, -.14, .36)], elbow=20)),
}
