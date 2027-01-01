// drive.js と同じインターフェースのメモリ内モック（デモモード用）。内容はリロードで消える。
import { FOLDER_MIME, SHORTCUT_MIME, sortEntries } from './md-utils.js';
import { formatDate } from './daily.js';

export class DriveError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'DriveError';
    this.status = status;
  }
}

const DEMO_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAHgAAABQCAIAAABd+SbeAABLiklEQVR4nOzV8Udz///H8a8kSXIlSZJcSZIkXZIkiSRJEkmSzJhkJolJZjIxM8nMmJnt7OzsbGdnZ2dnZ2dnOzs7Ozs7Ozvb2SRJIkmSRJIkib79Fe+fPv/A64ebx/35+r//8/7Ueb/rvV8N3s9G70eT973Z+9bifW31vrR5n9u9Tx3ex07vQ5f3vtt71+O97fXe9Hmv+71XA97LQe/FkPd82Hs24q398ypjXnncK014xUmvMOXlp73cjJed9TJzXnreSy14yUUvseTFl73Yihdd9SJrXnjdC214wU0vsOX1qLxutdel8Tq3vY4dr13rtem8p7vekz2vdd9r0XvNB97jQ6/J4D0yeo1HXoPJe3jsPTB79RbvvtW7d+LdPfXqbF6t3bvj8G47vRqXV+32qjzeLcC7CXo3IO867F1DvKuodwXzLuPeJcK7SHoXKO887Z1jvLOsd4bzTvPeKcE7KXonJO+47B1TvKM178iZd/jcO3ThHbz0Dlx5+6+9fTfev7fenjtv972368Hb+ejtePK2P3vbXrx/Xr0tb97md2/Th7fx09vw5a3/9tb93/+g/yto4KcO+K4HvhqAz0bgowl4bwbeWoDXVuClDXhuB546gMdO4KELuO8G7nqA217gpg+47geuBoDLQeBiCDgfBs5GgNo/QBkD5HFAmgDESUCYAvhpgJsB2FmAmQPoeYBaAMhFgFgC8GUAWwHQVQBZA+B1ANoAwE0A2AI8KsCtBlwawLkNOHYAuxaw6YDTXeBkD7DuAxY9YD4Ajg8BkwE4MgLGI8BgAg6PgQMzoLcA+1Zg7wTYPQV0NkBrB3YcwLYT0LgAtRtQeX7fBjZBYAMC1mFgDQFWUWAFA5ZxYIkAFklggQLmaWCOAWZZYIYDpnlgSgAmRWBCAsZlYEwBRmvAyBkwfA4MXQCDl8DAFdB/DfTdAH9vgZ47oPse6HoAOh+Bjieg/RloewH+vAItb0DzO9D0ATR+Ag1fQP038Avt+6nzfdf7vhp8n42+jybfe7PvrcX32up7afM9t/ueOnyPnb6HLt99t++ux3fb67vp8133+64GfJeDvosh3/mw72zEV/vnU8Z88rhPmvCJkz5hysdP+7gZHzvrY+Z89LyPWvCRiz5iyYcv+7AVH7rqQ9Z88LoP2vCBmz5gy+dR+dxqn0vjc277HDs+u9Zn0/lOd30nez7rvs+i95kPfMeHPpPBd2T0GY98BpPv8Nh3YPbpLb59q2/vxLd76tPZfFq7b8fh23b6NC6f2u1TeXxbgG8T9G1AvnXYt4b4VlHfCuZbxn1LhG+R9C1QvnnaN8f4ZlnfDOeb5n1Tgm9S9E1IvnHZN6b4Rmu+kTPf8Llv6MI3eOkbuPL1X/v6bnx/b309d77ue1/Xg6/z0dfx5Gt/9rW9+P68+lrefM3vvqYPX+Onr+HLV//t+4UGf+rA73rwqwH8bAQ/msD3ZvCtBXxtBV/awOd28KkDfOwEH7rA+27wrge87QVv+sDrfvBqALwcBC+GwPNh8GwErP0DlTFQHgelCVCcBIUpkJ8GuRmQnQWZOZCeB6kFkFwEiSUQXwaxFRBdBZE1EF4HoQ0Q/N3bFuhRgW416NKAzm3QsQPataBNB57ugid7oHUftOhB8wF4fAiaDOCRETQegQYTeHgMHphBvQXct4J7J+DuKaizgVo7uOMAt52gxgWq3aDKA279NgOCGxC4DoNrCLiKgisYuIyDSwS4SIILFDhPg3MMOMuCMxw4zYNTAjgpghMSOC6DYwo4WgNHzsDhc3DoAhy8BAeuwP5rsO8G/HsL9tyB3fdg1wPY+Qh2PIHtz2DbC/jnFWx5A5vfwaYPsPETbPgC67/B/0H/d9D+nzr/d73/q8H/2ej/aPK/N/vfWvyvrf6XNv9zu/+pw//Y6X/o8t93++96/Le9/ps+/3W//2rAfznovxjynw/7z0b8tX9+Zcwvj/ulCb846Rem/Py0n5vxs7N+Zs5Pz/upBT+56CeW/PiyH1vxo6t+ZM0Pr/uhDT+46Qe2/B6V3632uzR+57bfseO3a/02nf9013+y57fu+y16v/nAf3zoNxn8R0a/8chvMPkPj/0HZr/e4t+3+vdO/Lunfp3Nr7X7dxz+badf4/Kr3X6Vx78F+DdB/wbkX4f9a4h/FfWvYP5l3L9E+BdJ/wLln6f9c4x/lvXPcP5p3j8l+CdF/4TkH5f9Y4p/tOYfOfMPn/uHLvyDl/6BK3//tb/vxv/31t9z5+++93c9+Dsf/R1P/vZnf9uL/8+rv+XN3/zub/rwN376G7789d/+X2jopw76roe+GqDPRuijCXpvht5aoNdW6KUNem6Hnjqgx07ooQu674bueqDbXuimD7ruh64GoMtB6GIIOh+Gzkag2j9IGYPkcUiagMRJSJiC+GmIm4HYWYiZg+h5iFqAyEWIWILwZQhbgdBVCFmD4HUI+l3aJgRsQR4V5FZDLg3k3IYcO5BdC9l00OkudLIHWfchix4yH0DHh5DJAB0ZIeMRZDBBh8fQgRnSW6B9K7R3Au2eQjobpLVDOw5o2wlpXJDaDak80BYAbf6WA0HrMLSGQKsotIJByzi0RECLJLRAQfM0NMdAsyw0w0HTPDQlQJMiNCFB4zI0pkCjNWjkDBo+h4YuoMFLaOAK6r+G+m6gv7dQzx3UfQ91PUCdj1DHE9T+DLW9QH9eoZY3qPkdavqAGj+hhi+o/hv6hQ781AW+6wNfDYHPxsBHU+C9OfDWEnhtDby0BZ7bA08dgcfOwENX4L47cNcTuO0N3PQFrvsDVwOBy8HAxVDgfDhwNhKo/QsoYwF5PCBNBMTJgDAV4KcD3EyAnQ0wcwF6PkAtBMjFALEUwJcD2EoAXQ0gawF4PQBtBMDNALAV8KgCbnXApQk4twOOnYBdG7DpAqe7gZO9gHU/YNEHzAeB48OAyRA4MgaMRwGDKXB4HDgwB/SWwL41sHcS2D0N6GwBrT2w4whsOwMaV0DtDqg8gS0gsAkGNqDAOhxYQwKraGAFCyzjgSUisEgGFqjAPB2YYwKzbGCGC0zzgSkhMCkGJqTAuBwYUwKjtcDIWWD4PDB0ERi8DAxcBfqvA303gb+3gZ67QPd9oOsh0PkY6HgKtD8H2l4Cf14DLW+B5vdA00eg8TPQ8BWo/w78D/q/g4Z/6uDvevirAf5shD+a4Pdm+K0Ffm2FX9rg53b4qQN+7IQfuuD7bviuB77thW/64Ot++GoAvhyEL4bg82H4bASu/YOVMVgeh6UJWJyEhSmYn4a5GZidhZk5mJ6HqQWYXISJJRhfhrEVGF2FkTUY/o15AwY3YWAL9qhgtxp2aWDnNuzYge1a2KaDT3fhkz3Yug9b9LD5AD4+hE0G+MgIG49ggwk+PIYPzLDeAu9b4b0TePcU1tlgrR3eccDbTljjgtVuWOWBtwB4E4Q3fg8VDK8h8CoKr2DwMg4vEfAiCS9Q8DwNzzHwLAvPcPA0D08J8KQIT0jwuAyPKfBoDR45g4fP4aELePASHriC+6/hvhv47y3ccwd338NdD3DnI9zxBLc/w20v8J9XuOUNbn6Hmz7gxk+44Quu/4Z/oYM/dcHv+uBXQ/CzMfjRFHxvDr61BF9bgy9twef24FNH8LEz+NAVvO8O3vUEb3uDN33B6/7g1UDwcjB4MRQ8Hw6ejQRr/4LKWFAeD0oTQXEyKEwF+ekgNxNkZ4PMXJCeD1ILQXIxSCwF8eUgthJEV4PIWhBeD0IbQXAzCGwFPaqgWx10aYLO7aBjJ2jXBm264Olu8GQvaN0PWvRB80Hw+DBoMgSPjEHjUdBgCh4eBw/MQb0luG8N7p0Ed0+DOltQaw/uOILbzqDGFVS7gypPcAsIboLBDSi4DgfXkOAqGlzBgst4cIkILpLBBSo4TwfnmOAsG5zhgtN8cEoITorBCSk4LgfHlOBoLThyFhw+Dw5dBAcvgwNXwf7rYN9N8O9tsOcu2H0f7HoIdj4GO56C7c/Btpfgn9dgy1uw+T3Y9BFs/Aw2fAXrv4O/0KGfutB3feirIfTZGPpoCr03h95aQq+toZe20HN76Kkj9NgZeugK3XeH7npCt72hm77QdX/oaiB0ORi6GAqdD4fORkK1fyFlLCSPh6SJkDgZEqZC/HSImwmxsyFmLkTPh6iFELkYIpZC+HIIWwmhqyFkLQSvh6CNELgZArZCHlXIrQ65NCHndsixE7JrQzZd6HQ3dLIXsu6HLPqQ+SB0fBgyGUJHxpDxKGQwhQ6PQwfmkN4S2reG9k5Cu6chnS2ktYd2HKFtZ0jjCqndIZUntAWENsHQBhRah0NrSGgVDa1goWU8tESEFsnQAhWap0NzTGiWDc1woWk+NCWEJsXQhBQal0NjSmi0Fho5Cw2fh4YuQoOXoYGrUP91qO8m9Pc21HMX6r4PdT2EOh9DHU+h9udQ20voz2uo5S3U/B5q+gg1foYavkL136H/Qf930MhPHfJdj3w1IJ+NyEcT8t6MvLUgr63ISxvy3I48dSCPnchDF3Lfjdz1ILe9yE0fct2PXA0gl4PIxRByPoycjSC1f4gyhsjjiDSBiJOIMIXw0wg3g7CzCDOH0PMItYCQiwixhODLCLaCoKsI8nsv1xFoAwE3EWAL8agQtxpxaRDnNuLYQexaxKZDTneRkz3Euo9Y9Ij5ADk+REwG5MiIGI8Qgwk5PEYOzIjeguxbkb0TZPcU0dkQrR3ZcSDbTkTjQtRuROVBtgBkE0Q2IGT9919AkFUUWcGQZRxZIpBFElmgkHkamWOQWRaZ4ZBpHpkSkEkRmZCQcRkZU5DRGjJyhgyfI0MXyOAlMnCF9F8jfTfI31uk5w7pvke6HpDOR6TjCWl/RtpekD+vSMsb0vyONH0gjZ9IwxdS/438Qod/6sLf9eGvhvBnY/ijKfzeHH5rCb+2hl/aws/t4aeO8GNn+KErfN8dvusJ3/aGb/rC1/3hq4Hw5WD4Yih8Phw+GwnX/oWVsbA8HpYmwuJkWJgK89NhbibMzoaZuTA9H6YWwuRimFgK48thbCWMroaRtTC8HoY2wuBmGNgKe1Rhtzrs0oSd22HHTtiuDdt04dPd8Mle2LoftujD5oPw8WHYZAgfGcPGo7DBFD48Dh+Yw3pLeN8a3jsJ756Gdbaw1h7ecYS3nWGNK6x2h1We8BYQ3gTDG1B4HQ6vIeFVNLyChZfx8BIRXiTDC1R4ng7PMeFZNjzDhaf58JQQnhTDE1J4XA6PKeHRWnjkLDx8Hh66CA9ehgeuwv3X4b6b8N/bcM9duPs+3PUQ7nwMdzyF25/DbS/hP6/hlrdw83u46SPc+Blu+ArXf4d/odGfOvS7Hv1qQD8b0Y8m9L0ZfWtBX1vRlzb0uR196kAfO9GHLvS+G73rQW970Zs+9LofvRpALwfRiyH0fBg9G0Fr/1BlDJXHUWkCFSdRYQrlp1FuBmVnUWYOpedRagElF1FiCcWXUWwFRX93tYbC6yi0gYKbKLCFelSoW426NKhzG3XsoHYtatOhp7voyR5q3UctetR8gB4foiYDemREjUeowYQeHqMHZlRvQfet6N4JunuK6myo1o7uONBtJ6pxoWo3qvKgWwC6CaIbELoOo2u/LaHoCoYu4+gSgS6S6AKFztPoHIPOsugMh07z6JSATorohISOy+iYgo7W0JEzdPgcHbpABy/RgSu0/xrtu0H/3qI9d2j3Pdr1gHY+oh1PaPsz2vaC/nlFW97Q5ne06QNt/EQbvtD6b/R/0P8ddOSnLvJdH/lqiHw2Rj6aIu/NkbeWyGtr5KUt8tweeeqIPHZGHroi992Ru57IbW/kpi9y3R+5GohcDkYuhiLnw5GzkUjtX0QZi8jjEWkiIk5GhKkIPx3hZiLsbISZi9DzEWohQi5GiKUIvhzBViLoagRZi8DrEWgjAm5GgK2IRxVxqyMuTcS5HXHsROzaiE0XOd2NnOxFrPsRiz5iPogcH0ZMhsiRMWI8ihhMkcPjyIE5ordE9q2RvZPI7mlEZ4to7ZEdR2TbGdG4Imp3ROWJbAGRTTCyAUXW4cgaEllFIytYZBmPLBGRRTKyQEXm6cgcE5llIzNcZJqPTAmRSTEyIUXG5ciYEhmtRUbOIsPnkaGLyOBlZOAq0n8d6buJ/L2N9NxFuu8jXQ+RzsdIx1Ok/TnS9hL58xppeYs0v0eaPiKNn5GGr0j9d+QXGvupw77rsa8G7LMR+2jC3puxtxbstRV7acOe27GnDuyxE3vowu67sbse7LYXu+nDrvuxqwHschC7GMLOh7GzEaz2D1PGMHkckyYwcRITpjB+GuNmMHYWY+Yweh6jFjByESOWMHwZw34XtYohaxi8jkEbGLiJAVuYR4W51ZhLgzm3MccOZtdiNh12uoud7GHWfcyix8wH2PEhZjJgR0bMeIQZTNjhMXZgxvQWbN+K7Z1gu6eYzoZp7diOA9t2YhoXpnZjKg+2BWCbILYBYeswtoZgq79FYdgyji0R2CKJLVDYPI3NMdgsi81w2DSPTQnYpIhNSNi4jI0p2GgNGznDhs+xoQts8BIbuML6r7G+G+zvLdZzh3XfY10PWOcj1vGEtT9jbS/Yn1es5Q1rfseaPrDGT6zhC6v/xn6hoz910e/66FdD9LMx+tEUfW+OvrVEX1ujL23R5/boU0f0sTP60BW9747e9URve6M3fdHr/ujVQPRyMHoxFD0fjp6NRGv/ospYVB6PShNRcTIqTEX56Sg3E2Vno8xclJ6PUgtRcjFKLEXx5Si2EkVXo8haFF6PQhtRcDMKbEU9qqhbHXVpos7tqGMnatdGbbro6W70ZC9q3Y9a9FHzQfT4MGoyRI+MUeNR1GCKHh5HD8xRvSW6b43unUR3T6M6W1Rrj+44otvOqMYVVbujKk90C4hugtENKLoOR9eQ6CoaXcGiy3h0iYguktEFKjpPR+eY6CwbneGi03x0SohOitEJKTouR8eU6GgtOnIWHT6PDl1EBy+jA1fR/uto303072205y7afR/teoh2PkY7nqLtz9G2l+if12jLW7T5Pdr0EW38jDZ8Reu/o/+D/u+g8Z86/Lse/2rAPxvxjyb8vRl/a8FfW/GXNvy5HX/qwB878Ycu/L4bv+vBb3vxmz78uh+/GsAvB/GLIfx8GD8bwWv/cGUMl8dxaQIXJ3FhCuencW4GZ2dxZg6n53FqAScXcWIJx3+jXcHRVRxZw+F1HNrAwU0c2MI9Ktytxl0a3LmNO3Zwuxa36fDTXfxkD7fu4xY9bj7Ajw9xkwE/MuLGI9xgwg+P8QMzrrfg+1Z87wTfPcV1Nlxrx3cc+LYT17hwtRtXefAtAN8E8Q0IX4fxNQRfRfGV3wOG40sEvkjiCxQ+T+NzDD7L4jMcPs3jUwI+KeITEj4u42MKPlrDR87w4XN86AIfvMQHrvD+a7zvBv97i/fc4d33eNcD3vmIdzzh7c942wv+5xVvecOb3/GmD7zxE2/4wuu/8V/o2E9d7Ls+9tUQ+2yMfTTF3ptjby2x19bYS1vsuT321BF77Iw9dMXuu2N3PbHb3thNX+y6P3Y1ELscjF0Mxc6HY2cjsdq/mDIWk8dj0kRMnIwJUzF+OsbNxNjZGDMXo+dj1EKMXIwRSzF8OYatxNDVGLIWg9dj0EYM3IwBWzGPKuZWx1yamHM75tiJ2bUxmy52uhs72YtZ92MWfcx8EDs+jJkMsSNjzHgUM5hih8exA3NMb4ntW2N7J7Hd05jOFtPaYzuO2LYzpnHF1O6YyhPbAmKbYGwDiq3DsTUktorGVrDYMh5bImKLZGyBis3TsTkmNsvGZrjYNB+bEmKTYmxCio3LsTElNlqLjZzFhs9jQxexwcvYwFWs/zrWdxP7exvruYt138e6HmKdj7GOp1j7c6ztJfbnNdbyFmt+jzV9xBo/Yw1fsfrv2C808VNHfNcTXw3EZyPx0US8NxNvLcRrK/HSRjy3E08dxGMn8dBF3HcTdz3EbS9x00dc9xNXA8TlIHExRJwPE2cjRO0foYwR8jghTRDiJCFMEfw0wc0Q7CzBzBH0PEEtEOQiQfyuaJnAVgh0lUDWCHidgDYIcJMAtgiPinCrCZeGcG4Tjh3CriVsOuJ0lzjZI6z7hEVPmA+I40PCZCCOjITxiDCYiMNj4sBM6C3EvpXYOyF2TwmdjdDaiR0Hse0kNC5C7SZUHmILIDZBYgMi1mFiDSFWUWIFI5Z/6yKIRZJYoIh5mphjiFmWmOGIaZ6YEohJkZiQiHGZGFOI0RoxckYMnxNDF8TgJTFwRfRfE303xN9boueO6L4nuh6Izkei44lofybaXog/r0TLG9H8TjR9EI2fRMMXUf9N/A/6v4OO/9TFv+vjXw3xz8b4R1P8vTn+1hJ/bY2/tMWf2+NPHfHHzvhDV/y+O37XE7/tjd/0xa/741cD8cvB+MVQ/Hw4fjYSr/2LK2NxeTwuTcTFybgwFeen49xMnJ2NM3Nxej5OLcTJxTixFMeX49hKHF2NI2txeD0ObcTBzTiwFfeo4m513KWJO7fjjp24XRu36eKnu/GTvbh1P27Rx80H8ePDuMkQPzLGjUdxgyl+eBw/MMf1lvi+Nb53Et89jetsca09vuOIbzvjGldc7Y6rPPEtIL4Jxjeg+DocX0Piq2h8BYsv4/ElIr5Ixheo+Dwdn2Pis2x8hotP8/EpIT4pxiek+LgcH1Pio7X4yFl8+Dw+dBEfvIwPXMX7r+N9N/G/t/Geu3j3fbzrId75GO94irc/x9te4n9e4y1v8eb3eNNHvPEz3vAVr/+O/0KTP3Xkdz351UB+NpIfTeR7M/nWQr62ki9t5HM7+dRBPnaSD13kfTd510Pe9pI3feR1P3k1QF4OkhdD5PkweTZC1v6Ryhgpj5PSBClOksIUyU+T3AzJzpLMHEnPk9QCSf7uZ4nEl0lshURXSWSNhNdJaIMEN0lgi/SoSLeadGlI5zbp2CHtWtKmI093yZM90rpPWvSk+YA8PiRNBvLISBqPSIOJPDwmD8yk3kLuW8m9E3L3lNTZSK2d3HGQ205S4yLVblLlIbcAchMkNyByHSbXEHIVJVcwchknl34bI8kFipynyTmGnGXJGY6c5skpgZwUyQmJHJfJMYUcrZEjZ+TwOTl0QQ5ekgNXZP812XdD/r0le+7I7nuy64HsfCQ7nsj2Z7LthfzzSra8kc3vZNMH2fhJNnyR9d/kL3Tipy7xXZ/4akh8NiY+mhLvzYm3lsRra+KlLfHcnnjqSDx2Jh66EvfdibuexG1v4qYvcd2fuBpIXA4mLoYS58OJs5FE7V9CGUvI4wlpIiFOJoSpBD+d4GYS7GyCmUvQ8wlqIUEuJoilBL6cwFYS6GoCWUvA6wloIwFuJoCthEeVcKsTLk3CuZ1w7CTs2oRNlzjdTZzsJaz7CYs+YT5IHB8mTIbEkTFhPEoYTInD48SBOaG3JPatib2TxO5pQmdLaO2JHUdi25nQuBJqd0LlSWwBiU0wsQEl1uHEGpJYRRMrWGIZTywRiUUysUAl5unEHJOYZRMzXGKaT0wJiUkxMSElxuXEmJIYrSVGzhLD54mhi8TgZWLgKtF/nei7Sfy9TfTcJbrvE10Pic7HRMdTov050faS+POaaHlLNL8nmj4SjZ+Jhq9E/Xfif9D/HTT1U0d911NfDdRnI/XRRL03U28t1Gsr9dJGPbdTTx3UYyf10EXdd1N3PdRtL3XTR133U1cD1OUgdTFEnQ9TZyNU7R+ljFHyOCVNUOIkJUxR/DTFzVDsLMXMUfQ8Rf0mukgRSxS+TGErFLpKIWsUvE5BGxS4SQFblEdFudWUS0M5tynHDmXXUjYddbpLnexR1n3KoqfMB9TxIWUyUEdGynhEGUzU4TF1YKb0FmrfSu2dULunlM5Gae3UjoPadlIaF6V2UyoPtQVQmyC1AVHrMLWGUKsotYJRyzi1RFCLvyeNouZpao6hZllqhqOmeWpKoCZFakKixmVqTKFGa9TIGTV8Tg1dUIOX1MAV1X9N9d1Qf2+pnjuq+57qeqA6H6mOJ6r9mWp7of68Ui1vVPM71fRBNX5SDV9U/Tf1C538qUt+1ye/GpKfjcmPpuR7c/KtJfnamnxpSz63J586ko+dyYeu5H138q4nedubvOlLXvcnrwaSl4PJi6Hk+XDybCRZ+5dUxpLyeFKaSIqTSWEqyU8nuZkkO5tk5pL0fJJaSJKLSWIpiS8nsZUkuppE1pLwehLaSIKbSWAr6VEl3eqkS5N0bicdO0m7NmnTJU93kyd7Set+0qJPmg+Sx4dJkyF5ZEwaj5IGU/LwOHlgTuotyX1rcu8kuXua1NmSWntyx5HcdiY1rqTanVR5kltAchNMbkDJdTi5hiRX0eQKllzGk0tEcpFMLlDJeTo5xyRn2eQMl5zmk1NCclJMTkjJcTk5piRHa8mRs+TweXLoIjl4mRy4SvZfJ/tukn9vkz13ye77ZNdDsvMx2fGUbH9Otr0k/7wmW96Sze/Jpo9k42ey4StZ/538haZ/6ujvevqrgf5spD+a6Pdm+q2Ffm2lX9ro53b6qYN+7KQfuuj7bvquh77tpW/66Ot++mqAvhykL4bo82H6bISu/aOVMVoep6UJWpykhSman6a5GZqdpZk5mv7dzAJNLtLEEo0v09gKja7SyBoNr9PQBg1u0sAW7VHRbjXt0tDObdqxQ9u1tE1Hn+7SJ3u0dZ+26GnzAX18SJsM9JGRNh7RBhN9eEwfmGm9hd630nsn9O4prbPRWju946C3nbTGRavdtMpDbwH0JkhvQPQ6TK8h9CpKr2D0Mk4vEfQiSS/89kbTcww9y9IzHD3N01MCPSnSExI9LtNjCj1ao0fO6OFzeuiCHrykB67o/mu674b+e0v33NHd93TXA935SHc80e3PdNsL/eeVbnmjm9/ppg+68ZNu+KLrv+n/Qf930KmfutR3feqrIfXZmPpoSr03p95aUq+tqZe21HN76qkj9diZeuhK3Xen7npSt72pm77UdX/qaiB1OZi6GEqdD6fORlK1fyllLCWPp6SJlDiZEqZS/HSKm0mxsylmLkXPp6iFFLmYIpZS+HIKW0mhqylkLQWvp6CNFLiZArZSHlXKrU65NCnndsqxk7JrUzZd6nQ3dbKXsu6nLPqU+SB1fJgyGVJHxpTxKGUwpQ6PUwfmlN6S2rem9k5Su6cpnS2ltad2HKltZ0rjSqndKZUntQWkNsHUBpRah1NrSGoVTa1gqWU8tUSkFsnUApWap1NzTGqWTc1wqWk+NSWkJsXUhJQal1NjSmq0lho5Sw2fp4YuUoOXqYGrVP91qu8m9fc21XOX6r5PdT2kOh9THU+p9udU20vqz2uq5S3V/J5q+kg1fqYavlL136lf6PRPXfq7Pv3VkP5sTH80pd+b028t6dfW9Etb+rk9/dSRfuxMP3Sl77vTdz3p2970TV/6uj99NZC+HExfDKXPh9NnI+nav7QylpbH09JEWpxMC1NpfjrNzaTZ2TQzl6bn09RCmlxME0tpfDmNraTR1TSylobX09BGGtxMA1tpjyrtVqddmrRzO+3YSdu1aZsufbqbPtlLW/fTFn3afJA+PkybDOkjY9p4lDaY0ofH6QNzWm9J71vTeyfp3dO0zpbW2tM7jvS2M61xpdXutMqT3gLSm2B6A0qvw+k1JL2Kplew9DKeXiLSi2R6gUrP0+k5Jj3Lpme49DSfnhLSk2J6QkqPy+kxJT1aS4+cpYfP00MX6cHL9MBVuv863XeT/nub7rlLd9+nux7SnY/pjqd0+3O67SX95zXd8pZufk83faQbP9MNX+n67/QvNPNTx3zXM18NzGcj89HEvDczby3Mayvz0sY8tzNPHcxjJ/PQxdx3M3c9zG0vc9PHXPczVwPM5SBzMcScDzNnI0ztH6OMMfI4I00w4iQjTDH8NMPNMOwsw/xmOc9QCwy5yBBLDL7MYCsMusogawy8zkAbDLjJAFuMR8W41YxLwzi3GccOY9cyNh1zusuc7DHWfcaiZ8wHzPEhYzIwR0bGeMQYTMzhMXNgZvQWZt/K7J0wu6eMzsZo7cyOg9l2MhoXo3YzKg+zBTCbILMBMesws4YwqyizgjHLOLNEMIsks0Ax87/njWFmWWaGY6Z5ZkpgJkVmQmLGZWZMYUZrzMgZM3zODF0wg5fMwBXTf8303TB/b5meO6b7nul6YDofmY4npv2ZaXth/rwyLW9M8zvT9ME0fjINX0z9N/M/6P8OOvNTl/muz3w1ZD4bMx9NmffmzFtL5rU189KWeW7PPHVkHjszD12Z++7MXU/mtjdz05e57s9cDWQuBzMXQ5nz4czZSKb2L6OMZeTxjDSRESczwlSGn85wMxl2NsPMZej5DLWQIRczxFIGX85gKxl0NYOsZeD1DLSRATczwFbGo8q41RmXJuPczjh2MnZtxqbLnO5mTvYy1v2MRZ8xH2SODzMmQ+bImDEeZQymzOFx5sCc0Vsy+9bM3klm9zSjs2W09syOI7PtzGhcGbU7o/JktoDMJpjZgDLrcGYNyayimRUss4xnlojMIplZoDLzdGaOycyymRkuM81npoTMpJiZkDLjcmZMyYzWMiNnmeHzzNBFZvAyM3CV6b/O9N1k/t5meu4y3feZrodM52Om4ynT/pxpe8n8ec20vGWa3zNNH5nGz0zDV6b+O/MLzf7Usd/17FcD+9nIfjSx783sWwv72sq+tLHP7exTB/vYyT50sffd7F0Pe9vL3vSx1/3s1QB7OcheDLHnw+zZCFv7xypjrDzOShOsOMkKUyw/zXIzLPu7kzmWnmepBZZcZIklFl9msRUWXWWRNRZeZ6ENFtxkgS3Wo2LdatalYZ3brGOHtWtZm4493WVP9ljrPmvRs+YD9viQNRnYIyNrPGINJvbwmD0ws3oLu29l907Y3VNWZ2O1dnbHwW47WY2LVbtZlYfdAthNkN2A2HWYXUPYVZRdwdhlnF0i2EWSXaDYeZqd+22PZWc4dppnpwR2UmQnJHZcZscUdrTGjpyxw+fs0AU7eMkOXLH912zfDfv3lu25Y7vv2a4HtvOR7Xhi25/Zthf2zyvb8sY2v7NNH2zjJ9vwxdZ/s7/Q2Z+67Hd99qsh+9mY/WjKvjdn31qyr63Zl7bsc3v2qSP72Jl96Mred2fverK3vdmbvux1f/ZqIHs5mL0Yyp4PZ89GsrV/WWUsK49npYmsOJkVprL8dJabybKzWWYuS89nqYUsuZgllrL4chZbyaKrWWQtC69noY0suJkFtrIeVdatzro0Wed21rGTtWuzNl32dDd7spe17mct+qz5IHt8mDUZskfGrPEoazBlD4+zB+as3pLdt2b3TrK7p1mdLau1Z3cc2W1nVuPKqt1ZlSe7BWQ3wewGlF2Hs2tIdhXNrmDZZTy7RGQXyewClZ2ns3NMdpbNznDZaT47JWQnxeyElB2Xs2NKdrSWHTnLDp9nhy6yg5fZgats/3W27yb79zbbc5ftvs92PWQ7H7MdT9n252zbS/bPa7blLdv8nm36yDZ+Zhu+svXf2f9B/3fQ3E8d913PfTVwn43cRxP33sy9tXCvrdxLG/fczj11cI+d3EMXd9/N3fVwt73cTR933c9dDXCXg9zFEHc+zJ2NcLV/nDLGyeOcNMGJk5wwxfHTHPeb4izHzHH0PEctcOQiRyxx+DKHrXDoKoescfA6B21w4CYHbHEeFedWcy4N59zmHDucXcvZdNzpLneyx1n3OYueMx9wx4ecycAdGTnjEWcwcYfH3IGZ01u4fSu3d8LtnnI6G6e1czsObtvJaVyc2s2pPNwWwG2C3AbErcPcGsKtotwKxi3j3BLBLZLcAsXN09wcw83+njqOm+a5KYGbFLkJiRuXuTGFG61xI2fc8Dk3dMENXnIDV1z/Ndd3w/295XruuO57ruuB63zkOp649meu7YX788q1vHHN71zTB9f4yTV8cfXf3C907qcu912f+2rIfTbmPppy7825t5bca2vupS333J576sg9duYeunL33bm7ntxtb+6mL3fdn7sayF0O5i6GcufDubORXO1fThnLyeM5aSInTuaEqRw/neNmcuxsjpnL0fM5aiFHLuaIpRy+nMNWcuhqDlnLwes5aCMHbuaArZxHlXOrcy5Nzrmdc+zk7NqcTZc73c2d7OWs+zmLPmc+yB0f5kyG3JExZzzKGUy5w+PcgTmnt+T2rbm9k9zuaU5ny2ntuR1HbtuZ07hyandO5cltAblNMLcB5dbh3BqSW0VzK1huGc8tEblFMrdA5ebp3ByTm2VzM1xums9NCblJMTch5cbl3JiSG63lRs5yw+e5oYvc4GVu4CrXf53ru8n9vc313OW673NdD7nOx1zHU679Odf2kvvzmmt5yzW/55o+co2fuYavXP137hea/6njv+v5rwb+s5H/aOLfm/m3Fv61lX9p45/b+acO/rGTf+ji77v5ux7+tpe/6eOv+/mrAf5ykL8Y4s+H+bMRvvaPV8Z4eZyXJnhxkhemeP53GzM8O8szczw9z1MLPLnIE0s8vsxjKzy6yiNrPLzOQxs8uMkDW7xHxbvVvEvDO7d5xw5v1/I2HX+6y5/s8dZ93qLnzQf88SFvMvBHRt54xBtM/OExf2Dm9RZ+38rvnfC7p7zOxmvt/I6D33byGhevdvMqD78F8JsgvwHx6zC/hvCrKL+C8cs4v0TwiyS/QPHzND/H8LMsP/PbIc9PCfykyE9I/LjMjyn8aI0fOeOHz/mhC37wkh+44vuv+b4b/u8t33PHd9/zXQ985yPf8cS3P/NtL/yfV77ljW9+55s++MZPvuGLr//m/wf930Hnf+ry3/X5r4b8Z2P+oyn/3px/a8m/tuZf2vLP7fmnjvxjZ/6hK3/fnb/ryd/25m/68tf9+auB/OVg/mIofz6cPxvJ1/7llbG8PJ6XJvLiZF6YyvPTeW4mz87mmbk8PZ+nFvLkYp5YyuPLeWwlj67mkbU8vJ6HNvLgZh7YyntUebc679Lkndt5x07ers3bdPnT3fzJXt66n7fo8+aD/PFh3mTIHxnzxqO8wZQ/PM4fmPN6S37fmt87ye+e5nW2vNae33Hkt515jSuvdudVnvwWkN8E8xtQfh3OryH5VTS/guWX8fwSkV8k8wtUfp7OzzH5WTY/w+Wn+fyUkJ8U8xNSflzOjyn50Vp+5Cw/fJ4fusgPXuYHrvL91/m+m/zf23zPXb77Pt/1kO98zHc85duf820v+T+v+Za3fPN7vukj3/iZb/jK13/nf6GFnzrhu174ahA+G4WPJuG9WXhrEV5bhZc24bldeOoQHjuFhy7hvlu46xFue4WbPuG6X7gaEC4HhYsh4XxYOBsRav8EZUyQxwVpQhAnBeF3FdMCNyOwswIzJ9DzArUgkIsCsSTgywK2IqCrArImwOsCtCGAmwKwJXhUglstuDSCc1tw7Ah2rWDTCae7wsmeYN0XLHrBfCAcHwomg3BkFIxHgsEkHB4LB2ZBbxH2rcLeibB7KuhsgtYu7DiEbaegcQlqt6DyCFuAsAkKG5CwDgtriLCKCiuYsIwLS4SwSAoLlDBPC3OMMMsKM5ww/VujIEyKwoQkjMvCmCKM1oSRM2H4XBi6EAYvhYErof9a6LsR/t4KPXdC973Q9SB0PgodT0L7s9D2Ivx5FVrehOZ3oelDaPwUGr6E+m/hF7rwU1f4ri98NRQ+GwsfTYX35sJbS+G1tfDSVnhuLzx1FB47Cw9dhfvuwl1P4ba3cNNXuO4vXA0ULgcLF0OF8+HC2Uih9q+gjBXk8YI0URAnC8JUgZ8ucDMFdrbAzBXo+QK1UCAXC8RSAV8uYCsFdLWArBXg9QK0UQA3C8BWwaMquNUFl6bg3C44dgp2bcGmK5zuFk72Ctb9gkVfMB8Ujg8LJkPhyFgwHhUMpsLhceHAXNBbCvvWwt5JYfe0oLMVtPbCjqOw7SxoXAW1u6DyFLaAwiZY2IAK63BhDSmsooUVrLCMF5aIwiJZWKAK83RhjinMsoUZrjDNF6aEwqRYmJAK43JhTCmM1gojZ4Xh88LQRWHwsjBwVei/LvTdFP7eFnruCt33ha6HQudjoeOp0P5caHsp/HkttLwVmt8LTR+Fxs9Cw1eh/rvwP+j/Dlr8qRO/68WvBvGzUfxoEt+bxbcW8bVVfGkTn9vFpw7xsVN86BLvu8W7HvG2V7zpE6/7xasB8XJQvBgSz4fFsxGx9k9UxkR5XJQmRPE3vCmRnxa5GZGdFZk5kZ4XqQWRXBSJJRFfFrEVEV0VkTURXhehDRHcFIEt0aMS3WrRpRGd26JjR7RrRZtOPN0VT/ZE675o0YvmA/H4UDQZxCOjaDwSDSbx8Fg8MIt6i7hvFfdOxN1TUWcTtXZxxyFuO0WNS1S7RZVH3ALETVDcgMR1WFxDxFVUXMHEZVxcIsRFUlygxHlanGPEWVac4cRpXpz6PX6iOCGJ47I4poijNXHkTBw+F4cuxMFLceBK7L8W+27Ev7diz53YfS92PYidj2LHk9j+LLa9iH9exZY3sfldbPoQGz/Fhi+x/lv8hS7+1BW/64tfDcXPxuJHU/G9ufjWUnxtLb60FZ/bi08dxcfO4kNX8b67eNdTvO0t3vQVr/uLVwPFy8HixVDxfLh4NlKs/SsqY0V5vChNFMXJojBV5KeL3EyRnS0yc0V6vkgtFMnFIrFUxJeL2EoRXS0ia0V4vQhtFMHNIrBV9KiKbnXRpSk6t4uOnaJdW7Tpiqe7xZO9onW/aNEXzQfF48OiyVA8MhaNR0WDqXh4XDwwF/WW4r61uHdS3D0t6mxFrb244yhuO4saV1HtLqo8xS2guAkWN6DiOlxcQ4qraHEFKy7jxSWiuEgWF6jiPF2cY4qzbHGGK07zxSmhOCkWJ6TiuFwcU4qjteLIWXH4vDh0URy8LA5cFfuvi303xb+3xZ67Yvd9seuh2PlY7Hgqtj8X216Kf16LLW/F5vdi00ex8bPY8FWs/y7+Qks/ddJ3vfTVIH02Sh9N0nuz9NYivbZKL23Sc7v01CE9dkoPXdJ9t3TXI932Sjd90nW/dDUgXQ5KF0PS+bB0NiLV/knKmCSPS9LvEiYlYUripyVuRmJnJWZOouclakEiFyViScKXJWxFQlclZE2C1yVoQwI3JWBL8qgkt1pyaSTntuTYkexayaaTTnelkz3Jui9Z9JL5QDo+lEwG6cgoGY8kg0k6PJYOzJLeIu1bpb0TafdU0tkkrV3acUjbTknjktRuSeWRtgBpE5Q2IGkdltYQaRWVVjBpGZeWCGmRlBYoaZ6W5hhplpVmOGmal6YEafK3TEkal6UxRRqtSSNn0vC5NHQhDV5KA1dS/7XUdyP9vZV67qTue6nrQep8lDqepPZnqe1F+vMqtbxJze9S04fU+Ck1fEn139L/oP876NJPXem7vvTVUPpsLH00ld6bS28tpdfW0ktb6bm99NRReuwsPXSV7rtLdz2l297STV/pur90NVC6HCxdDJXOh0tnI6Xav5IyVpLHS9JESZwsCVMlfrrEzZTY2RIzV6LnS9RCiVwsEUslfLmErZTQ1RKyVoLXS9BGCdwsAVslj6rkVpdcmpJzu+TYKdm1JZuudLpbOtkrWfdLFn3JfFA6PiyZDKUjY8l4VDKYSofHpQNzSW8p7VtLeyel3dOSzlbS2ks7jtK2s6RxldTukspT2gJKm2BpAyqtw6U1pLSKllaw0jJeWiJKi2RpgSrN06U5pjTLlma40jRfmhJKk2JpQiqNy6UxpTRaK42clYbPS0MXpcHL0sBVqf+61HdT+ntb6rkrdd+Xuh5KnY+ljqdS+3Op7aX057XU8lZqfi81fZQaP0sNX6X679IvtPxTJ3/Xy18N8mej/NEkvzfLby3ya6v80iY/t8tPHfJjp/zQJd93y3c98m2vfNMnX/fLVwPy5aB8MSSfD8tnI3Ltn6yMyfLvBiZkcVIWpmR+WuZmZHZWZuZkel6mFmRyUSaWZHxZxlZkdFVG1mR4XYY2ZHBTBrZkj0p2q2WXRnZuy44d2a6VbTr5dFc+2ZOt+7JFL5sP5OND2WSQj4yy8Ug2mOTDY/nALOst8r5V3juRd09lnU3W2uUdh7ztlDUuWe2WVR55C5A3QXkDktdheQ2RV1F5BZOXcXmJkBdJeYGS52l5jpFnWXmGk6d5eUqQJ0V54rdPWR5T5NGaPHImD5/LQxfy4KU8cCX3X8t9N/LfW7nnTu6+l7se5M5HueNJbn+W217kP69yy5vc/C43fciNn3LDl1z/Lf9Cl3/qyt/15a+G8mdj+aOp/N5cfmspv7aWX9rKz+3lp47yY2f5oat8312+6ynf9pZv+srX/eWrgfLlYPliqHw+XD4bKdf+lZWxsjxelibK4mRZmCrz02VupszOlpm5Mj1fphbK5GKZWCrjy2VspYyulpG1MrxehjbK4GYZ2Cp7VGW3uuzSlJ3bZcdO2a4t23Tl093yyV7Zul+26Mvmg/LxYdlkKB8Zy8ajssFUPjwuH5jLekt531reOynvnpZ1trLWXt5xlLedZY2rrHaXVZ7yFlDeBMsbUHkdLq8h5VW0vIKVl/HyElFeJMsLVHmeLs8x5Vm2PMOVp/nylFCeFMsTUnlcLo8p5dFaeeSsPHxeHrooD16WB67K/dflvpvy39tyz125+77c9VDufCx3PJXbn8ttL+U/r+WWt3Lze7npo9z4WW74Ktd/l/8H/d9BV37qKt/1la+Gymdj5aOp8t5ceWupvLZWXtoqz+2Vp47KY2floaty312566nc9lZu+irX/ZWrgcrlYOViqHI+XDkbqdT+VZSxijxekSYq4mRFmKrw0xVupsLOVpi5Cj1foRYq5GKFWKrgyxVspYKuVpC1CrxegTYq4GYF2Kp4VBW3uuLSVJzbFcdOxa6t2HSV093KyV7Ful+x6Cvmg8rxYcVkqBwZK8ajisFUOTyuHJgrektl31rZO6nsnlZ0torWXtlxVLadFY2ronZXVJ7KFlDZBCsbUGUdrqwhlVW0soJVlvHKElFZJCsLVGWerswxlVm2MsNVpvnKlFCZFCsTUmVcrowpldFaZeSsMnxeGbqoDF5WBq4q/deVvpvK39tKz12l+77S9VDpfKx0PFXanyttL5U/r5WWt0rze6Xpo9L4WWn4qtR/V36hlZ865bte+WpQPhuVjyblvVl5a1FeW5WXNuW5XXnqUB47lYcu5b5buetRbnuVmz7lul+5GlAuB5WLIeV8WDkbUWr/FOX3no0r0oQiTirClMJPK9yMws4qzJxCzyvUgkIuKsSSgi8r2IqCrirImgKvK9CGAm4qwJbiUSluteLSKM5txbGj2LWKTaec7ione4p1X7HoFfOBcnyomAzKkVExHikGk3J4rByYFb1F2bcqeyfK7qmisylau7LjULadisalqN2KyqNsAcomqGxAyjqsrCHKKqqsYMoyriwRyiKpLFDKPK3MMcosq8xwyjSvTAnKpKhMSMr477+jKKM1ZeRMGT5Xhi6UwUtl4Erpv1b6bpS/t0rPndJ9r3Q9KJ2PSseT0v6stL0of16Vljel+V1p+lAaP5WGL6X+W/mFrv7UVb/rq18N1c/G6kdT9b25+tZSfW2tvrRVn9urTx3Vx87qQ1f1vrt611O97a3e9FWv+6tXA9XLwerFUPV8uHo2Uq39qypjVXm8Kk1UxcmqMFXlp6vcTJWdrTJzVXq+Si1UycUqsVTFl6vYShVdrSJrVXi9Cm1Uwc0qsFX1qKpuddWlqTq3q46dql1btemqp7vVk72qdb9q0VfNB9Xjw6rJUD0yVo1HVYOpenhcPTBX9ZbqvrW6d1LdPa3qbFWtvbrjqG47qxpXVe2uqjzVLaC6CVY3oOo6XF1DqqtodQWrLuPVJaK6SFYXqOo8XZ1jqrNsdYarTvPVKaE6KVYnpOq4XB1TqqO1/2+n7j9a8RswjpOZmZmOmZmZ6ZgkSc6RJEkkSZJIkiSRJEkiSZJEkiSJJEkSSZIkkiRJ1Of5+WMmk5kxMzMz49z9Fd+f7n/hdXlfnw3os5581rHPWvFZoz6rzWc09lkV/4x8fYYTn6Hvz2DyM5D69Kc/fZnPyuynN/fpyX+6C5+u4qez9Okof/4f+r+DBv8qQNkBSk5QdIGCG+Q9IOcF2V8g4wNpP0gFQDIIvkMgEQZfERD/DWJRYKqBqgGiFrA6QOoBagDgL/hoBO9N4K0ZvLaAl1bw3Aae2sFjB3joBPdd4K4b3PaAm15w3Qeu+sHlALgYBOdD4GwYnI6Ak1FwPAaOxsHhBDiYBPtTYG8a7M6AnVmwPQe25sHmAthYBOtLYG0ZrK6AlVWwvAaW1sHiBljYBPNbYG4bzO6AmV0wvQem9sHkAZg4BONHYOwYjJ6AkVMwfAaGzsHgBRi4BP1XoO8a9N6AnlvQfQe67kHnA+h4BO1PoO0ZtL6AllfQ/Aaa3kHjB/gDQAMC9QTUMVArQI0C1QZEY6AqDiJfIJwAoW8QTIJACvjTwJcBlVngzQFPHrgLwFUEzhJwlMEPNPxXAcsOWHLCogsW3DDvgTkvzP6CGR9M+2EqAJNB+B2CiTD8isD4bxiLQlMNVQ0UtZDVQVIPUQMEf+FHI3xvgm/N8LUFvrTC5zb41A4fO+BDJ7zvgnfd8LYH3vTC6z541Q8vB+DFIDwfgmfD8HQEnozC4zF4NA4PJ+DBJNyfgnvTcHcG7szC7Tm4NQ83F+DGIlxfgmvLcHUFrqzC5TW4tA4XN+DCJpzfgnPbcHYHzuzC6T04tQ8nD+DEIRw/gmPHcPQEjpzC4TM4dA4HL+DAJey/gn3XsPcG9tzC7jvYdQ87H2DHI2x/gm3PsPUFtrzC5jfY9A4bP+AfABsQrCewjsFaAWsUrDYwGoNVcRj5guEEDH3DYBIGUtCfhr4MrMxCbw568tBdgK4idJagowx/oNG/ClR2oJITFV2o4EZ5D8p5UfYXyvhQ2o9SAZQMou8QSoTRVwTFf6NYFJlqpGqQqEWsDpF6hH4W/4s+GtF7E3prRq8t6KUVPbehp3b02IEeOtF9F7rrRrc96KYXXfehq350OYAuBtH5EDobRqcj6GQUHY+ho3F0OIEOJtH+FNqbRrszaGcWbc+hrXm0uYA2FtH6ElpbRqsraGUVLa+hpXW0uIEWNtH8FprbRrM7aGYXTe+hqX00eYAmDtH4ERo7RqMnaOQUDZ+hoXM0eIEGLlH/Feq7Rr03qOcWdd+hrnvU+YA6HlH7E2p7Rq0vqOUVNb+hpnfU+IH+/BSLUD1BdQzVClSjULVB0RiqiqPIFwonUOgbBZMokEL+NPJlUGUWeXPIk0fuAnIVkbOEHGX0f+j/Dhr/q8BlBy45cdGFC26c9+CcF2d/4YwPp/04FcDJIP4O4UQYf0Vw/DeORbGpxqoGi1rM6jCpx6gBg7/4oxG/N+G3Zvzagl9a8XMbfmrHjx34oRPfd+G7bnzbg2968XUfvurHlwP4YhCfD+GzYXw6gk9G8fEYPhrHhxP4YBLvT+G9abw7g3dm8fYc3prHmwt4YxGvL+G1Zby6gldW8fIaXlrHixt4YRPPb+G5bTy7g2d28fQentrHkwd44hCPH+GxYzx6gkdO8fAZHjrHgxd44BL3X+G+a9x7g3tucfcd7rrHnQ+44xG3P+G2Z9z6gltecfMbbnrHjR/4D8ANCNcTXMdwrcA1ClcbHI3hqjiOfOFwAoe+cTCJAynsT2NfBldmsTeHPXnsLmBXETtL2FHGP9DkXwUpO0jJSYouUnCTvIfkvCT7i2R8JO0nqQBJBsl3iCTC5CtC4r9JLEpMNVE1RNQSVkfIz9YNBPwlH43kvYm8NZPXFvLSSp7byFM7eewgD53kvovcdZPbHnLTS677yFU/uRwgF4PkfIicDZPTEXIySo7HyNE4OZwgB5Nkf4rsTZPdGbIzS7bnyNY82VwgG4tkfYmsLZPVFbKySpbXyNI6WdwgC5tkfovMbZPZHTKzS6b3yNQ+mTwgE4dk/IiMHZPREzJySobPyNA5GbwgA5ek/4r0XZPeG9JzS7rvSNc96XwgHY+k/Ym0PZPWF9LySprfSNM7afwgfwBp+OmWkDpGagWpUaTakGiMVMVJ5IuEEyT0TYJJEkgRf5r4MqQyS7w54skTd4G4isRZIo4y+YGm/ypo2UFLTlp00YKb5j0056XZXzTjo2k/TQVoMki/QzQRpl8RGv9NY1FqqqmqoaKWsjpK6ilqoOAv/Wik7030rZm+ttCXVvrcRp/a6WMHfeik9130rpve9tCbXnrdR6/66eUAvRik50P0bJiejtCTUXo8Ro/G6eEEPZik+1N0b5ruztCdWbo9R7fm6eYC3Vik60t0bZmurtCVVbq8RpfW6eIGXdik81t0bpvO7tCZXTq9R6f26eQBnTik40d07JiOntCRUzp8RofO6eAFHbik/Ve075r23tCeW9p9R7vuaecD7Xik7U+07Zm2vtCWV9r8RpveaeMH/QNoA6L1hNYxWitojaLVhkZjtCpOI180nKChbxpM0kCK+tPUl6GVWerNUU+eugvUVaTOEnWU6f+h/zto9q+ClR2s5GRFFyu4Wd7Dcl6W/cUyPpb2s1SAJYPsO8QSYfYVYfHfLBZlppqpGiZqGfvJqZ6hBgb+so9G9t7E3prZawt7aWXPbeypnT12sIdOdt/F7rrZbQ+76WXXfeyqn10OsItBdj7EzobZ6Qg7GWXHY+xonB1OsINJtj/F9qbZ7gzbmWXbc2xrnm0usI1Ftr7E1pbZ6gpbWWXLa2xpnS1usIVNNr/F5rbZ7A6b2WXTe2xqn00esIlDNn7Exo7Z6AkbOWXDZ2zonA1esIFL1n/F+q5Z7w3ruWXdd6zrnnU+sI5H1v7E2p5Z6wtreWXNb6zpnTV+sD+ANSBW/3OTjNUKVqNYtWHRGKuKs8gXCydY6JsFkyyQYv4082VYZZZ5c8yTZ+4CcxWZs8QcZfYDzf9V8LKDl5y86OIFN897eM7Ls794xsfTfp4K8GSQf4d4Isy/Ijz+m8ei3FRzVcNFLWd1nNRz1MDBX/7RyN+b+Fszf23hL638uY0/tfPHDv7Qye+7+F03v+3hN738uo9f9fPLAX4xyM+H+NkwPx3hJ6P8eIwfjfPDCX4wyfen+N40353hO7N8e45vzfPNBb6xyNeX+NoyX13hK6t8eY0vrfPFDb6wyee3+Nw2n93hM7t8eo9P7fPJAz5xyMeP+NgxHz3hI6d8+IwPnfPBCz5wyfuveN81773hPbe8+4533fPOB97xyNufeNszb33hLa+8+Y03vfPGD/4H8AbE6wmvY7xW8BrFqw2PxnhVnEe+eDjBQ988mOSBFPenuS/DK7Pcm+OePHcXuKvInSXuKPMfaPGvQpQdouQURZcouEXeI3Jekf0lMj6R9otUQCSD4jskEmHxFRHx3yIWFaZaqBohfvatE6ReoAYB/oqPRvHeJN6axWuLeGkVz23iqV08doiHTnHfJe66xW2PuOkV133iql9cDoiLQXE+JM6GxemIOBkVx2PiaFwcToiDSbE/Jfamxe6M2JkV23Nia15sLoiNRbG+JNaWxeqKWFkVy2tiaV0sboiFTTG/Jea2xeyOmNkV03tial9MHoiJQzF+JMaOxeiJGDkVw2di6FwMXoiBS9F/JfquRe+N6LkV3Xei6150PoiOR9H+JNqeReuLaHkVzW+i6V00fog/QDQgUU9E3U/DQtQoUW1ENCaq4iLyJcIJEfoWwaQIpIQ/LXwZUZkV3pzw5IW7IFxF4SwJR1n8H/q/g5b/KmTZIUtOWXTJglvmPTLnldlfMuOTab9MBWQyKL9DMhGWXxEZ/y1jUWmqpaqRolayOknqJWqQ4K/8aJTvTfKtWb62yJdW+dwmn9rlY4d86JT3XfKuW972yJteed0nr/rl5YC8GJTnQ/JsWJ6OyJNReTwmj8bl4YQ8mJT7U3JvWu7OyJ1ZuT0nt+bl5oLcWJTrS3JtWa6uyJVVubwml9bl4oZc2JTzW3JuW87uyJldOb0np/bl5IGcOJTjR3LsWI6eyJFTOXwmh87l4IUcuJT9V7LvWvbeyJ5b2X0nu+5l54PseJTtT7LtWba+yJZX2fwmm95l44f8A2QDkvVE1jFZK2SNktVGRmOyKi4jXzKckKFvGUzKQEr609KXkZVZ6c1JT166C9JVlM6SdJTlD7T6V6HKDlVyqqJLFdwq71E5r8r+UhmfSvtVKqCSQfUdUomw+oqo+G8ViypTrdTPsrWK1SlSr1CDAn/VR6N6b1Jvzeq1Rb20quc29dSuHjvUQ6e671J33eq2R930qus+ddWvLgfUxaA6H1Jnw+p0RJ2MquMxdTSuDifUwaTan1J702p3Ru3Mqu05tTWvNhfUxqJaX1Jry2p1Ra2squU1tbSuFjfUwqaa31Jz22p2R83squk9NbWvJg/UxKEaP1Jjx2r0RI2cquEzNXSuBi/UwKXqv1J916r3RvXcqu471XWvOh9Ux6Nqf1Jtz6r1RbW8quY31fSuGj/UH6AakKonqo6p2p+Slao2KhpTVXEV+VLhhAp9q2BSBVLKn1a+jKrMKm9OefLKXVCuonKWlKOsfqD1vwpdduiSUxdduuDWeY/OeXX2l874dNqvUwGdDOrvkE6E9VdEx3/rWFSbaq1qtKjVrE6Teo0aNPirPxr1e5N+a9avLfqlVT+36ad2/dihHzr1fZe+69a3PfqmV1/36at+fTmgLwb1+ZA+G9anI/pkVB+P6aNxfTihDyb1/pTem9a7M3pnVm/P6a15vbmgNxb1+pJeW9arK3plVS+v6aV1vbihFzb1/Jae29azO3pmV0/v6al9PXmgJw71+JEeO9ajJ3rkVA+f6aFzPXihBy51/5Xuu9a9N7rnVnff6a573fmgOx51+5Nue9atL7rlVTe/6aZ33fih/wDdgHQ90XVM1wpdo3S10dGYrorryJcOJ3ToWweTOpDS/rT2ZXRlVntz2pPX7oJ2FbWzpB1l/X/o/w7a/KswZYcpOU3RZQpuk/eYnNdkf5mMz6T9JhUwyaD5DplE2HxFTPy3iUWN+Ymnxohaw+oMqTeowYC/5qPRvDeZt2bz2mJeWs1zm3lqN48d5qHT3HeZu25z22Nues11n7nqN5cD5mLQnA+Zs2FzOmJORs3xmDkaN4cT5mDS7E+ZvWmzO2N2Zs32nNmaN5sLZmPRrC+ZtWWzumJWVs3ymllaN4sbZmHTzG+ZuW0zu2Nmds30npnaN5MHZuLQjB+ZsWMzemJGTs3wmRk6N4MXZuDS9F+ZvmvTe2N6bk33nem6N50PpuPRtD+ZtmfT+mJaXk3zm2l6N40f5g8wDcjUE1PHTK0wNT/HaUw0ZqriJvJlwgkT+jbBpAmkjD9tfBlTmTXenPHkjbtgXEXjLBlH2fxA238VtuywJactumzBbfMem/Pa7C+b8dm036YCNhm03yGbCNuviI3/trGoNdVW1VhRa1mdJfUWNVjw13402vcm+9ZsX1vsS6t9brNP7faxwz502vsue9dtb3vsTa+97rNX/fZywF4M2vMhezZsT0fsyag9HrNH4/Zwwh5M2v0puzdtd2fszqzdnrNb83ZzwW4s2vUlu7ZsV1fsyqpdXrNL63Zxwy5s2vktO7dtZ3fszK6d3rNT+3bywE4c2vEjO3ZsR0/syKkdPrND53bwwg5c2v4r23dte29sz63tvrNd97bzwXY82vYn2/ZsW19sy6ttfrNN77bxw/4BtgHZemLrmK0VtkbZamOjMVsVt5EvG07Y0LcNJm0gZf1p68vYyqz15qwnb90F6ypaZ8k6yrbifxeK9WGkgxT1AAAAAElFTkSuQmCC';

function b64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

const nodes = new Map(); // id -> {id,name,mimeType,parents,modifiedTime,version,content,trashed,rev,history}
let seq = 0;

const delay = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

function meta(n) {
  return {
    id: n.id,
    name: n.name,
    mimeType: n.mimeType,
    modifiedTime: n.modifiedTime,
    version: String(n.version),
    headRevisionId: `rev-${n.rev}`,
    trashed: !!n.trashed,
    parents: [...n.parents],
    ...(n.targetId ? { shortcutDetails: { targetId: n.targetId, targetMimeType: n.targetMimeType } } : {}),
  };
}

function add({ id, name, mimeType, parent, content = null }) {
  const node = {
    id: id || `mock-${++seq}`,
    name,
    mimeType,
    parents: parent ? [parent] : [],
    modifiedTime: now(),
    version: 1,
    rev: 1, // headRevisionId の元。本文が変わったときだけ進める（rename では進めない）
    content,
    trashed: false,
    history: new Map(), // rev 番号 -> その版の本文（テキストのみ。readRevisionText 用）
  };
  if (typeof content === 'string') node.history.set(1, content);
  nodes.set(node.id, node);
  return node;
}

function get(id, { allowTrashed = false } = {}) {
  const n = nodes.get(id);
  if (!n || (n.trashed && !allowTrashed)) throw new DriveError(404, 'ファイルが見つかりません');
  return n;
}

/** version / modifiedTime を進める。content が true なら本文の変更として headRevisionId も進める */
function bump(n, content = false) {
  n.version += 1;
  if (content) n.rev += 1;
  n.modifiedTime = now();
}

/** 本文を書き換える（外部変更・保存の共通処理）。headRevisionId を進め、版の履歴に残す */
function setContent(n, text) {
  n.content = text;
  bump(n, true);
  n.history.set(n.rev, text);
}

function folder(id, name, parent) {
  return add({ id, name, mimeType: FOLDER_MIME, parent });
}
function shortcut(id, name, parent, targetId) {
  const n = add({ id, name, mimeType: SHORTCUT_MIME, parent });
  n.targetId = targetId;
  n.targetMimeType = nodes.get(targetId) ? nodes.get(targetId).mimeType : 'text/markdown';
  return n;
}
function note(id, name, parent, content) {
  return add({ id, name, mimeType: 'text/markdown', parent, content });
}

// ---- 初期データ ----
add({ id: 'root', name: 'マイドライブ', mimeType: FOLDER_MIME, parent: null });
folder('demo-root', 'デモ', 'root');
folder('demo-research', '研究', 'demo-root');
folder('demo-research-att', 'attachments', 'demo-research');
folder('demo-daily', '日記', 'demo-root');
folder('demo-att', 'attachments', 'demo-root');
folder('demo-hidden', '.obsidian', 'demo-root');
add({ id: 'demo-img-sample', name: 'sample.png', mimeType: 'image/png', parent: 'demo-att', content: b64ToBlob(DEMO_PNG_B64, 'image/png') });
add({ id: 'demo-img-local', name: 'local.png', mimeType: 'image/png', parent: 'demo-research-att', content: b64ToBlob(DEMO_PNG_B64, 'image/png') });

// ---- Obsidian リンク形式のデモデータ（§12.7。すべて架空の内容） ----
/** 最小の有効な PDF（空白1ページ） */
function minimalPdf() {
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>',
  ];
  let out = '%PDF-1.1\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([out], { type: 'application/pdf' });
}
add({ id: 'demo-app-json', name: 'app.json', mimeType: 'application/json', parent: 'demo-hidden', content: JSON.stringify({ attachmentFolderPath: '/attachments' }, null, 2) });
// ピン留め（§16。Obsidian のブックマークと同じ形式。グループの中のノートも一覧に出る）
add({
  id: 'demo-bookmarks-json',
  name: 'bookmarks.json',
  mimeType: 'application/json',
  parent: 'demo-hidden',
  content: JSON.stringify(
    {
      items: [
        { type: 'file', ctime: 1765000000000, path: 'はじめに.md' },
        { type: 'group', ctime: 1765000000001, title: '研究', items: [{ type: 'file', ctime: 1765000000002, path: '研究/研究メモ.md' }] },
      ],
    },
    null,
    2,
  ),
});
add({ id: 'demo-pdf-sample', name: 'サンプル資料.pdf', mimeType: 'application/pdf', parent: 'demo-att', content: minimalPdf() });
note('demo-common-research', '共通メモ.md', 'demo-research', `# 共通メモ（研究フォルダ）

同じ名前のノートが日記フォルダにもあります。

## 手順

ここは「研究」フォルダのほうの共通メモです。
`);
note('demo-common-daily', '共通メモ.md', 'demo-daily', `# 共通メモ（日記フォルダ）

同じ名前のノートが研究フォルダにもあります。
`);
note('demo-link-demo', 'リンクのデモ.md', 'demo-root', `# Obsidian リンクのデモ

## ノートへのリンク

- 名前だけ: [[研究メモ]]
- パス付き＋表示名: [[研究/研究メモ|表示名つきのリンク]]
- 見出し付き: [[共通メモ#手順]]（同名が2つあるので、このノートと同じフォルダ → パスが短いほう、の順で選ばれます）
- フォルダ指定で選ぶ: [[日記/共通メモ]] と [[研究/共通メモ]]
- 存在しないリンク: [[まだ無いノート]]

## ファイル

- PDF へのリンク: [[サンプル資料.pdf]]
- 画像の埋め込み: ![[sample.png|120]]

![[サンプル資料.pdf]]

## ノートの埋め込み

![[研究メモ]]

\`[[コードの中は変換しない]]\`
`);

note('demo-welcome', 'はじめに.md', 'demo-root', `# Abasidian デモ

これは **デモモード** です。Google にログインせずに、すべての機能を試せます（内容はリロードで消えます）。

## タスクリスト

- [ ] プレビューでこのチェックボックスを押してみる
- [x] 完了済みのタスク
- [ ] 編集画面で Enter を押すとリストが続く
  - [ ] ネストしたタスク

コードブロック内は数えません:

\`\`\`
- [ ] これはコードなのでチェックできない
\`\`\`

- [ ] コードブロックの後ろのタスク

## リンク

- [[研究メモ]] を開く
- [[存在しないノート]]（見つからないとトースト）
- [外部リンク](https://example.com)

## 画像

Obsidian 形式（attachments から探す）:

![[sample.png|200]]

標準形式（相対パス）は [[研究メモ]] を参照。

## タグ

本文の #デモ や入れ子の #研究/実験 はタグになります。押すとサイドバーに、そのタグの付いたノートの一覧が出ます。
編集画面で \`#\` に続けて1文字入力すると、既存のタグが候補に出ます。

タグにならないもの: \`#コードの中\`、[[研究メモ#TODO]]、#123
`);

note('demo-research-note', '研究メモ.md', 'demo-research', `---
tags:
  - 研究
  - 研究/実験
status: 進行中
---
# 研究メモ

相対パスの画像（同じフォルダの attachments）:

![ローカル画像](attachments/local.png)

親フォルダの画像:

![親の画像](../attachments/sample.png)

見つからない画像:

![](attachments/missing.png)

## TODO

- [ ] 実験データを整理する
- [ ] 論文を読む
- [x] 環境構築

戻る: [[はじめに]]
`);

note('demo-daily-note', '2026-12-07.md', 'demo-daily', `# 2026-12-07 #日記

- [ ] 買い物
- [ ] メール返信
`);

// ---- デイリーノート用のデモデータ（すべて架空の内容。前日ノートは実際の今日の3日前の日付） ----
{
  const today = new Date();
  const offset = (n) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
  const iso = (d) => formatDate(d, 'YYYY-MM-DD');
  folder('demo-templates', 'templates', 'demo-root');
  folder('demo-daily-folder', 'Daily', 'demo-root');
  add({
    id: 'demo-daily-config',
    name: 'daily-notes.json',
    mimeType: 'application/json',
    parent: 'demo-hidden',
    content: JSON.stringify({ format: 'YYYYMMDD', folder: 'Daily', template: 'templates/Daily Note Template' }, null, 2),
  });
  note('demo-daily-template', 'Daily Note Template.md', 'demo-templates', `<%*
// デモ用の架空テンプレート。実行ブロックは実行されず取り除かれます。
const today = tp.file.title;
-%>
#DailyNote

# スケジュール

- （ここに予定が入ります）

# Daily Tasks

- [ ] メールチェック

# Heavy Tasks

<% heavy || "- [ ] " %>

# To do
<% todo || "- [ ] " %>

# 買い物リスト
<% shop || "- [ ] " %>

# 活動記録
## 前日
<% prevLog || "- " %>
## 当日
- 
`);
  note('demo-daily-prev', `${formatDate(offset(-3), 'YYYYMMDD')}.md`, 'demo-daily-folder', `#DailyNote

# スケジュール

- （ここに予定が入ります）

# Daily Tasks

- [ ] メールチェック

# Heavy Tasks

- [ ] 報告書の下書きを書く（締切 ${md(offset(0))}）
- [x] 資料の整理が終わった
- [ ] 発表スライドを作る（締め切り：${iso(offset(1))}）
- [ ] 実験計画を見直す（締切：${md(offset(3))}）
- [ ] 来月の準備をする（締切：${iso(offset(20))}）

# To do
- [ ] 友人に連絡する
- [x] 本を返却する
- [ ] 書類を提出する（締切 ${md(offset(2))}）

# 買い物リスト
- [ ] 牛乳
- [x] 電池
- [ ] ノート

# 活動記録
## 前日
- 古い記録
## 当日
- 
- 午前：報告書の構成を考えた
- 午後：資料を整理した
-
  - 補足メモ
`);
}

// ---- vault の外にあるファイルへのリンクのデモデータ（§13。すべて架空の内容。「デモ」フォルダの外＝マイドライブ直下に置く） ----
{
  folder('demo-outside', '資料', 'root');
  folder('demo-outside-old', 'アーカイブ', 'demo-outside');
  add({ id: 'demo-outside-pdf', name: '外部資料.pdf', mimeType: 'application/pdf', parent: 'demo-outside', content: minimalPdf() });
  add({ id: 'demo-outside-img', name: '外部図.png', mimeType: 'image/png', parent: 'demo-outside', content: b64ToBlob(DEMO_PNG_B64, 'image/png') });
  // 同名の PDF が2か所（更新日時が新しいのは「資料」直下のほう）
  add({ id: 'demo-dup-new', name: '同名資料.pdf', mimeType: 'application/pdf', parent: 'demo-outside', content: minimalPdf() });
  add({ id: 'demo-dup-old', name: '同名資料.pdf', mimeType: 'application/pdf', parent: 'demo-outside-old', content: minimalPdf() });
  nodes.get('demo-dup-old').modifiedTime = '2025-01-10T09:00:00.000Z';
  nodes.get('demo-dup-new').modifiedTime = '2026-06-20T09:00:00.000Z';
  note('demo-outside-demo', 'vault外リンクのデモ.md', 'demo-root', `# vault の外のファイルへのリンク

このノートのリンク先は、ルートフォルダ（デモ）の**外**（マイドライブの「資料」フォルダ）にあります。

## 1つだけ見つかるもの

- リンク: [[外部資料.pdf]]
- 画像の埋め込み: ![[外部図.png|160]]

![[外部資料.pdf]]

## 同名のファイルが複数あるもの

- [[同名資料.pdf]]（押すと、どれを開くか選べます）

## どこにもないもの

- [[存在しない資料.pdf]]
`);
}

// ---- ショートカットのデモデータ（§18。リンク先は「デモ」フォルダの外） ----
{
  note('demo-ext-note', '外部ノート.md', 'demo-outside', `# 外部ノート

このノートは「デモ」フォルダの外（マイドライブの「資料」フォルダ）にあり、ショートカットで見えています。編集すると元のファイルに保存されます。

- [[研究メモ]]（vault の中のノート）
- #デモ
`);
  folder('demo-ext-folder', '共有プロジェクト', 'root');
  note('demo-ext-plan', '計画.md', 'demo-ext-folder', '# 計画\n\nフォルダのショートカットの中にあるノートです。\n');
  folder('demo-travel', '旅行', 'root');
  note('demo-article', 'おすすめの行き先.md', 'demo-travel', '# おすすめの行き先\n\nドライブの URL から開いた、vault の外のノートです。\n\n- [次の記事](次の記事.md)\n\n![図](fig.png)\n');
  note('demo-article2', '次の記事.md', 'demo-travel', '# 次の記事\n');
  add({ id: 'demo-article-img', name: 'fig.png', mimeType: 'image/png', parent: 'demo-travel', content: b64ToBlob(DEMO_PNG_B64, 'image/png') });
  note('demo-url-note', 'ドライブのURLのデモ.md', 'demo-root', `# ドライブの URL

- ノート（アプリの中で開く）: [おすすめの行き先](https://drive.google.com/file/d/demo-article/view)
- PDF（ドライブで開く）: [外部資料](https://drive.google.com/file/d/demo-outside-pdf/view)
- フォルダ（ドライブで開く）: [旅行](https://drive.google.com/drive/folders/demo-travel)
`);
  // リンク用ファイル（§22）
  note('demo-lf-note', '行き先メモ.link.md', 'demo-daily', '[おすすめの行き先](https://drive.google.com/file/d/demo-article/view)\n');
  note('demo-lf-folder', '旅行の資料.link.md', 'demo-root', '[旅行](https://drive.google.com/drive/folders/demo-travel2)\n');
  folder('demo-travel2', '50_旅行', 'root');
  note('demo-t2-a', '京都.md', 'demo-travel2', '# 京都\n');
  folder('demo-t2-sub', '2027', 'demo-travel2');
  note('demo-t2-b', '沖縄.md', 'demo-t2-sub', '# 沖縄\n');
  shortcut('demo-sc-note', '外部ノート.md', 'demo-root', 'demo-ext-note');
  shortcut('demo-sc-folder', '共有プロジェクト', 'demo-root', 'demo-ext-folder');
  shortcut('demo-sc-broken', 'リンク切れ.md', 'demo-research', 'demo-no-such-file');
}

// ---- 自動マージのデモ（§14.4。すべて架空の内容） ----
note('demo-merge-demo', '自動マージのデモ.md', 'demo-root', `# 自動マージのデモ

別の場所の変更が重ならなければ、保存時に自動でまとめられます。

## 試し方（ブラウザのコンソール）

1. 「メモ」の最後に何か入力する（保存はまだしなくてよい）。
2. コンソールで \`window.__mockDrive.touchCalendar('demo-merge-demo')\` を実行する（予定の区間だけが外部で書き換わる）。
3. 1.5 秒後の自動保存で、両方の変更がまとまります。
4. 同じ行を別々に編集した場合は、従来どおり競合のダイアログが出ます:
   \`window.__mockDrive.editExternally('demo-merge-demo', (t) => t.replace('- 買い物', '- 買い物（外部）'))\`

## 予定

<!-- calendar-auto:start -->
- 09:00 朝会
<!-- calendar-auto:end -->

## タスク

- [ ] 買い物
- [ ] メール返信

## メモ

- 
`);

// ---- インターフェース ----
export async function getRootFolder() {
  await delay();
  return meta(get('root'));
}

export async function listChildren(folderId) {
  await delay();
  get(folderId);
  const list = [...nodes.values()].filter((n) => !n.trashed && n.parents.includes(folderId));
  return sortEntries(list.map(meta));
}

export async function getMetadata(id) {
  await delay(15);
  return meta(get(id, { allowTrashed: true }));
}

export async function readText(id) {
  await delay();
  const n = get(id, { allowTrashed: true });
  if (n.mimeType === SHORTCUT_MIME) throw new DriveError(403, 'Only files with binary content can be directly downloaded.');
  return typeof n.content === 'string' ? n.content : '';
}

/** 過去の版の本文。履歴に無ければ 404（本物の Drive でも古い版は消えることがある） */
export async function readRevisionText(id, revId) {
  await delay();
  const n = get(id, { allowTrashed: true });
  const num = Number(String(revId).replace(/^rev-/, ''));
  if (!n.history.has(num)) throw new DriveError(404, '版が見つかりません');
  return n.history.get(num);
}

export async function readBlob(id) {
  await delay();
  const n = get(id);
  return n.content instanceof Blob ? n.content : new Blob([n.content || ''], { type: n.mimeType });
}

export async function updateText(id, text, { keepalive = false, mimeType } = {}) {
  void keepalive;
  void mimeType;
  await delay();
  const n = get(id, { allowTrashed: true }); // 本物の Drive もゴミ箱のファイルへ書けてしまうので、モックも同じにする
  setContent(n, text);
  return meta(n);
}

export async function createText(parentId, name, text, mimeType = 'text/markdown') {
  await delay();
  get(parentId);
  return meta(add({ name, mimeType, parent: parentId, content: text }));
}

export async function createFolder(parentId, name) {
  await delay();
  get(parentId);
  return meta(add({ name, mimeType: FOLDER_MIME, parent: parentId }));
}

export async function uploadBlob(parentId, name, blob) {
  await delay(150);
  get(parentId);
  return meta(add({ name, mimeType: blob.type || 'application/octet-stream', parent: parentId, content: blob }));
}

export async function rename(id, newName) {
  await delay();
  const n = get(id);
  n.name = newName;
  bump(n); // 本文は変わらないので headRevisionId は進めない
  return meta(n);
}

export async function trash(id) {
  await delay();
  get(id).trashed = true;
  return { id };
}

export async function findChild(parentId, name, { folder = false } = {}) {
  await delay(15);
  const n = [...nodes.values()].find(
    (x) =>
      !x.trashed &&
      x.parents.includes(parentId) &&
      x.name === name &&
      (x.mimeType === FOLDER_MIME) === folder,
  );
  return n ? meta(n) : null;
}

export async function findByName(name) {
  await delay();
  return [...nodes.values()].filter((n) => !n.trashed && n.name === name && n.mimeType !== FOLDER_MIME).map(meta);
}

/** 名前の完全一致で、ドライブ全体（vault の外も）からまとめて探す。NFC 正規化で比較。見つからない名前は空配列 */
export async function findManyByName(names) {
  await delay();
  const keys = [...new Set(names.map((n) => String(n).normalize('NFC')))];
  const result = new Map(keys.map((k) => [k, []]));
  for (const n of nodes.values()) {
    if (n.trashed || n.mimeType === FOLDER_MIME) continue;
    const list = result.get(n.name.normalize('NFC'));
    if (list) list.push(meta(n));
  }
  return result;
}

export async function search(text) {
  await delay();
  const q = text.toLowerCase();
  return [...nodes.values()]
    .filter(
      (n) =>
        !n.trashed &&
        /\.md$/i.test(n.name) &&
        (n.name.toLowerCase().includes(q) || (typeof n.content === 'string' && n.content.toLowerCase().includes(q))),
    )
    .slice(0, 50)
    .map(meta);
}

/** デモでは Drive のビューアは開けないので about:blank にする */
export function fileViewUrl(id) {
  return `about:blank#${encodeURIComponent(id)}`;
}

export function filePreviewUrl(id) {
  return `about:blank#${encodeURIComponent(id)}`;
}

// ---- iOS の PDF 作成用の一時ファイル（§17.5）。nodes には入れない（一覧や検索に出さない） ----
const tempDocs = new Map(); // id -> {id, name, createdTime}
let lastTempHtml = '';

export async function createTempDoc(name, html) {
  await delay();
  const id = `mock-temp-${++seq}`;
  tempDocs.set(id, { id, name, createdTime: now() });
  lastTempHtml = String(html);
  return { id };
}

export async function exportDocPdf(id) {
  await delay(100);
  if (!tempDocs.has(id)) throw new DriveError(404, 'ファイルが見つかりません');
  return minimalPdf();
}

export async function deleteTempDoc(id) {
  await delay();
  tempDocs.delete(id); // 無ければ成功扱い
}

export async function listTempDocs() {
  await delay(15);
  return [...tempDocs.values()].map((t) => ({ id: t.id, createdTime: t.createdTime }));
}

// ---- デモ用フック: コンソールから window.__mockDrive.touch(fileId) で外部変更を模擬 ----
if (typeof window !== 'undefined') {
  window.__mockDrive = {
    /** ファイルを外部で書き換えた状態にする（version と headRevisionId が進み、末尾に1行追記される） */
    touch(fileId) {
      const n = get(fileId);
      if (typeof n.content === 'string') setContent(n, `${n.content}\n\n(外部で変更されました ${new Date().toLocaleTimeString('ja-JP')})\n`);
      else bump(n, true);
      return meta(n);
    },
    /** 任意の外部変更を模擬する。fn(今の本文) が返した文字列が新しい本文になる（版の履歴にも残る） */
    editExternally(fileId, fn) {
      const n = get(fileId);
      if (typeof n.content !== 'string') throw new Error('テキストのファイルではありません');
      const next = fn(n.content);
      if (typeof next !== 'string') throw new Error('fn は新しい本文（文字列）を返してください');
      setContent(n, next);
      return meta(n);
    },
    /** 「自動取得」の区間（calendar-auto:start 〜 end）の中身を書き換える（Mac の自動処理の模擬） */
    touchCalendar(fileId, lines = [`- ${new Date().toLocaleTimeString('ja-JP')} 外部で更新された予定`]) {
      return this.editExternally(fileId, (text) =>
        text.replace(
          /(<!-- calendar-auto:start -->\n)[\s\S]*?(\n?<!-- calendar-auto:end -->)/,
          (_, a, b) => `${a}${lines.join('\n')}${b.startsWith('\n') ? b : `\n${b}`}`,
        ),
      );
    },
    /** ファイルを外部でゴミ箱へ入れた状態にする（getMetadata は trashed: true を返す） */
    trashExternally(fileId) {
      const n = get(fileId);
      n.trashed = true;
      return meta(n);
    },
    /** 全ファイル一覧（id と名前の確認用） */
    files() {
      return [...nodes.values()].filter((n) => !n.trashed).map((n) => ({ id: n.id, name: n.name, version: n.version, headRevisionId: `rev-${n.rev}` }));
    },
    text(fileId) {
      return get(fileId).content;
    },
    /** 残っている PDF 用の一時ファイル */
    tempDocs() {
      return [...tempDocs.values()].map((t) => ({ ...t }));
    },
    /** 最後に createTempDoc へ渡された HTML */
    lastTempHtml() {
      return lastTempHtml;
    },
  };
}
